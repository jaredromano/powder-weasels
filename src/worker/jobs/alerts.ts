import { MOUNTAINS_BY_ID } from '../../shared/mountains.ts';
import { STALE_AFTER_HOURS, type Band, type SnowRange, type WindowHours } from '../../shared/types.ts';
import type { Env } from '../env.ts';
import { loadSnowForecasts, nextWindow } from '../lib/forecast-store.ts';
import { localTime } from '../lib/local-time.ts';
import { loadPushTargets, sendMessages, type PushMessage } from '../lib/push.ts';
import { inchRange } from '../lib/snow-text.ts';

const FIRST_HOUR = 6;
const LAST_HOUR = 21;
const UPDATE_RATIO = 1.5;
const UPDATE_GAP_S = 12 * 3600;
const REARM_RATIO = 0.7;
const TTL_S = 12 * 3600;

const BAND_TEXT: Record<Band, string> = { base: 'at the base', mid: 'at mid-mountain', summit: 'at the summit' };

interface FollowRow {
  member_id: string;
  mountain_id: string;
  threshold_in: number;
  window_hours: WindowHours;
  band: Band;
  timezone: string;
  last_amount_in: number | null;
  last_sent_at: number | null;
}

interface Alert extends PushMessage {
  memberId: string;
  mountainId: string;
  amount: number;
}

export async function runAlerts(env: Env, now: number): Promise<void> {
  const [{ results: allFollows }, devices] = await Promise.all([
    env.DB.prepare(
      `SELECT f.member_id, f.mountain_id, f.threshold_in, f.window_hours, f.band, m.timezone, s.last_amount_in, s.last_sent_at
       FROM follows f
       JOIN members m ON m.id = f.member_id
       LEFT JOIN alert_state s ON s.member_id = f.member_id AND s.mountain_id = f.mountain_id
       WHERE EXISTS (SELECT 1 FROM push_subscriptions p WHERE p.member_id = f.member_id)`,
    ).all<FollowRow>(),
    loadPushTargets(env),
  ]);

  const awake = new Set(
    [...new Set(allFollows.map((f) => f.timezone))].filter((timezone) => {
      const hour = localTime(now, timezone)?.hour;
      return hour !== undefined && hour >= FIRST_HOUR && hour <= LAST_HOUR;
    }),
  );
  const follows = allFollows.filter((f) => awake.has(f.timezone));
  const forecasts = new Map(
    (await loadSnowForecasts(env, [...new Set(follows.map((f) => f.mountain_id))]))
      .filter((f) => now - f.fetchedAt <= STALE_AFTER_HOURS * 3600)
      .map((f) => [f.mountainId, f.data]),
  );

  const alerts: Alert[] = [];
  const rearmed: [memberId: string, mountainId: string][] = [];
  for (const follow of follows) {
    const data = forecasts.get(follow.mountain_id);
    const name = MOUNTAINS_BY_ID.get(follow.mountain_id)?.name;
    const targets = devices.get(follow.member_id);
    if (!data || !name || !targets) continue;
    try {
      const range = nextWindow(data, follow.band, now, follow.window_hours);
      const action = decide(follow, range.agreed, now);
      if (action === 'rearm') rearmed.push([follow.member_id, follow.mountain_id]);
      if (action === 'send' || action === 'update') {
        alerts.push({
          memberId: follow.member_id,
          mountainId: follow.mountain_id,
          amount: range.agreed!,
          targets,
          ttlSeconds: TTL_S,
          payload: {
            title: action === 'update' ? `Forecast is up: ${name}` : `Snow alert: ${name}`,
            body: alertBody(range, follow),
            url: `/m/${follow.mountain_id}`,
            tag: `storm-${follow.mountain_id}`,
          },
        });
      }
    } catch (err) {
      console.error('alert check failed', follow.member_id, follow.mountain_id, err);
    }
  }

  if (rearmed.length > 0) {
    await env.DB.prepare(
      `DELETE FROM alert_state WHERE (member_id, mountain_id) IN
         (SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(?))`,
    )
      .bind(JSON.stringify(rearmed))
      .run();
  }

  await sendMessages(env, alerts, (sent) => saveState(env, sent, now));
}

async function saveState(env: Env, sent: Alert[], now: number): Promise<void> {
  // The join drops follows removed while sending, which would otherwise fail the foreign key for every row.
  await env.DB.prepare(
    `INSERT INTO alert_state (member_id, mountain_id, last_amount_in, last_sent_at)
     SELECT f.member_id, f.mountain_id, json_extract(j.value, '$[2]'), ?2
     FROM json_each(?1) j
     JOIN follows f ON f.member_id = json_extract(j.value, '$[0]') AND f.mountain_id = json_extract(j.value, '$[1]')
     WHERE true
     ON CONFLICT (member_id, mountain_id) DO UPDATE SET last_amount_in = excluded.last_amount_in, last_sent_at = excluded.last_sent_at`,
  )
    .bind(JSON.stringify(sent.map((a) => [a.memberId, a.mountainId, a.amount])), now)
    .run();
}

function decide(follow: FollowRow, amount: number | null, now: number): 'send' | 'update' | 'rearm' | 'nothing' {
  if (amount === null) return 'nothing';
  if (follow.last_sent_at === null || follow.last_amount_in === null) return amount >= follow.threshold_in ? 'send' : 'nothing';
  const sinceSent = now - follow.last_sent_at;
  if (amount >= UPDATE_RATIO * follow.last_amount_in && sinceSent >= UPDATE_GAP_S) return 'update';
  if (amount < REARM_RATIO * follow.threshold_in || sinceSent >= follow.window_hours * 3600) return 'rearm';
  return 'nothing';
}

function alertBody(range: SnowRange, follow: FollowRow): string {
  const models = inchRange(range.low!, range.high!);
  return `${Math.round(range.agreed!)}" ${BAND_TEXT[follow.band]} in the next ${follow.window_hours} h (models: ${models})`;
}
