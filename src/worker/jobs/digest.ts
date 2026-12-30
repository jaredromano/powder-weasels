import { MOUNTAINS_BY_ID } from '../../shared/mountains.ts';
import { MODELS, STALE_AFTER_HOURS, WINDOWS, type ModelId, type Mountain, type SnowRange } from '../../shared/types.ts';
import type { Env } from '../env.ts';
import { loadSummitForecasts, rangeOf, type SummitForecast } from '../lib/forecast-store.ts';
import { writeDigests, type DigestFacts } from '../lib/gemini.ts';
import { localTime } from '../lib/local-time.ts';
import { loadPushTargets, sendMessages, type PushMessage } from '../lib/push.ts';
import { inchRange } from '../lib/snow-text.ts';

const FIRST_HOUR = 6;
const LAST_HOUR = 9;
const TTL_S = 6 * 3600;
/** Keeps the encrypted payload well under the 4 KB push limit. */
const MAX_MOUNTAINS_IN_PUSH = 5;

interface MemberRow {
  id: string;
  timezone: string;
  mountains: string; // JSON array of ids
  sent_dates: string; // JSON array
}

interface MountainDigest {
  mountain: Mountain;
  date: string; // in the mountain's timezone
  fetchedAt: number;
  facts: DigestFacts;
  next72: SnowRange;
}

type DigestText = { text: string; source: 'gemini' | 'template' };

interface MemberDigest extends PushMessage {
  memberId: string;
  date: string; // in the member's timezone
}

export async function runDigest(env: Env, now: number): Promise<void> {
  const yesterdayUtc = new Date((now - 86400) * 1000).toISOString().slice(0, 10);
  const [{ results: members }, devices] = await Promise.all([
    env.DB.prepare(
      `SELECT m.id, m.timezone,
         (SELECT json_group_array(mountain_id) FROM follows WHERE member_id = m.id) AS mountains,
         (SELECT json_group_array(digest_date) FROM digest_sends WHERE member_id = m.id AND digest_date >= ?) AS sent_dates
       FROM members m
       WHERE m.digest_enabled = 1
         AND EXISTS (SELECT 1 FROM follows WHERE member_id = m.id)
         AND EXISTS (SELECT 1 FROM push_subscriptions WHERE member_id = m.id)`,
    )
      .bind(yesterdayUtc)
      .all<MemberRow>(),
    loadPushTargets(env),
  ]);

  const due = members.flatMap((row) => {
    const local = localTime(now, row.timezone);
    if (!local || local.hour < FIRST_HOUR || local.hour > LAST_HOUR) return [];
    if ((JSON.parse(row.sent_dates) as string[]).includes(local.date)) return [];
    return [{ id: row.id, date: local.date, mountainIds: JSON.parse(row.mountains) as string[] }];
  });
  if (due.length === 0) return;

  const digests = await loadMountainDigests(env, now, [...new Set(due.flatMap((m) => m.mountainIds))]);
  if (digests.length === 0) return;
  const texts = await digestTexts(env, digests);

  const messages: MemberDigest[] = [];
  for (const member of due) {
    const targets = devices.get(member.id);
    const followed = digests.filter((d) => member.mountainIds.includes(d.mountain.id));
    if (!targets || followed.length === 0) continue;
    messages.push({ memberId: member.id, date: member.date, targets, ttlSeconds: TTL_S, payload: digestPayload(followed, texts) });
  }

  await sendMessages(env, messages, (sent) => recordSends(env, sent));
}

async function recordSends(env: Env, sent: MemberDigest[]): Promise<void> {
  // The join drops members who left while sending, which would otherwise fail the foreign key for every row.
  await env.DB.prepare(
    `INSERT OR IGNORE INTO digest_sends (member_id, digest_date)
     SELECT m.id, json_extract(j.value, '$[1]') FROM json_each(?) j JOIN members m ON m.id = json_extract(j.value, '$[0]')`,
  )
    .bind(JSON.stringify(sent.map((m) => [m.memberId, m.date])))
    .run();
}

/** Mountains with a current forecast, snowiest first. */
async function loadMountainDigests(env: Env, now: number, mountainIds: string[]): Promise<MountainDigest[]> {
  const digests: MountainDigest[] = [];
  for (const { mountainId, fetchedAt, data } of await loadSummitForecasts(env, mountainIds)) {
    const mountain = MOUNTAINS_BY_ID.get(mountainId);
    if (!mountain || now - fetchedAt > STALE_AFTER_HOURS * 3600) continue;
    try {
      digests.push({
        mountain,
        date: localTime(now, mountain.timezone)!.date,
        fetchedAt,
        facts: digestFacts(mountain, data, now),
        next72: nextHours(data, now, 72),
      });
    } catch (err) {
      console.error('digest skipped a mountain', mountainId, err);
    }
  }
  return digests.sort((a, b) => (b.next72.agreed ?? -1) - (a.next72.agreed ?? -1));
}

/** Gemini's text for the current forecast if there is one. Otherwise new text, which replaces the day's stored one. */
async function digestTexts(env: Env, digests: MountainDigest[]): Promise<Map<string, DigestText>> {
  const { results } = await env.DB.prepare(
    `SELECT mountain_id, text, source FROM digests
     WHERE source = 'gemini' AND (mountain_id, digest_date, fetched_at) IN
       (SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]') FROM json_each(?))`,
  )
    .bind(JSON.stringify(digests.map((d) => [d.mountain.id, d.date, d.fetchedAt])))
    .all<DigestText & { mountain_id: string }>();
  const texts = new Map<string, DigestText>(results.map((r) => [r.mountain_id, { text: r.text, source: r.source }]));

  const missing = digests.filter((d) => !texts.has(d.mountain.id));
  if (missing.length === 0) return texts;
  const written = await writeDigests(env, missing.map((d) => d.facts));
  for (const { mountain, next72 } of missing) {
    const text = written.get(mountain.id);
    texts.set(mountain.id, text ? { text, source: 'gemini' } : { text: templateText(next72), source: 'template' });
  }
  await env.DB.prepare(
    `INSERT OR REPLACE INTO digests (mountain_id, digest_date, text, source, fetched_at)
     SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'), json_extract(value, '$[3]'),
       json_extract(value, '$[4]')
     FROM json_each(?)`,
  )
    .bind(
      JSON.stringify(
        missing.map(({ mountain, date, fetchedAt }) => {
          const { text, source } = texts.get(mountain.id)!;
          return [mountain.id, date, text, source, fetchedAt];
        }),
      ),
    )
    .run();
  return texts;
}

const nextHours = (data: SummitForecast, now: number, hours: number) =>
  rangeOf(data.snowIn, data.startHour, now, now + hours * 3600);

function digestFacts(mountain: Mountain, data: SummitForecast, now: number): DigestFacts {
  const snowIn: DigestFacts['snowIn'] = {};
  for (const hours of WINDOWS) {
    const { agreed, low, high } = nextHours(data, now, hours);
    snowIn[`next${hours}h`] = { agreed, low, high };
  }
  const first = Math.max(0, Math.floor((now - data.startHour) / 3600));
  const next24 = (byModel: Record<ModelId, (number | null)[]>) =>
    MODELS.flatMap((model) => byModel[model].slice(first, first + 24)).filter((value) => value !== null);
  const temps = next24(data.tempF);
  const winds = next24(data.windMph);
  return {
    id: mountain.id,
    name: mountain.name,
    snowIn,
    next24h: {
      summitLowF: temps.length ? Math.round(Math.min(...temps)) : null,
      summitHighF: temps.length ? Math.round(Math.max(...temps)) : null,
      summitMaxWindMph: winds.length ? Math.round(Math.max(...winds)) : null,
    },
  };
}

function templateText({ agreed, low, high }: SnowRange): string {
  if (agreed === null || low === null || high === null) return 'Not enough model data for the next 72 h.';
  const range = `models: ${inchRange(low, high)}`;
  if (Math.round(agreed) === 0) return `Little or no snow in the next 72 h (${range}).`;
  return `${Math.round(agreed)}" at the summit in the next 72 h (${range}).`;
}

function digestPayload(followed: MountainDigest[], texts: Map<string, DigestText>): PushMessage['payload'] {
  const shown = followed.slice(0, MAX_MOUNTAINS_IN_PUSH).map((d) => ({ name: d.mountain.name, ...texts.get(d.mountain.id)! }));
  const lines = shown.map((d) => `${d.name}: ${d.text}`);
  if (followed.length > shown.length) lines.push(`+${followed.length - shown.length} more in the app`);
  if (shown.some((d) => d.source === 'gemini')) lines.push('Summaries are AI-written.');

  const top = followed[0]!;
  const inches = Math.round(top.next72.agreed ?? 0);
  return {
    title: inches > 0 ? `${top.mountain.name}: ${inches}" in the next 72 h` : 'Snow digest',
    body: lines.join('\n'),
    url: '/',
    tag: 'digest',
  };
}
