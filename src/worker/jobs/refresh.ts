import type { Mountain } from '../../shared/types.ts';
import { MOUNTAINS } from '../../shared/mountains.ts';
import type { Env } from '../env.ts';
import { loadSnowForecasts } from '../lib/forecast-store.ts';
import { addNwsSnow, fetchNwsSnow, keepNwsSnow } from '../lib/nws.ts';
import { fetchForecasts } from '../lib/open-meteo.ts';
import { fetchConditions } from '../lib/snotel.ts';
import { fetchHistory } from '../lib/snow-history.ts';

// More than one per run goes over the CPU limit.
const BATCH = 1;
const MAX_AGE = 3 * 3600;
const RETRY_AFTER = 30 * 60;

type Table = 'forecasts' | 'conditions' | 'snow_history';

export async function runForecastRefresh(env: Env, now: number): Promise<void> {
  await refresh(env, now, 'forecasts', MOUNTAINS, async (due) => {
    const [forecasts, nws] = await Promise.all([fetchForecasts(due, now), Promise.allSettled(due.map(fetchNwsSnow))]);
    for (const [i, mountain] of due.entries()) {
      const forecast = forecasts.get(mountain.id);
      const result = nws[i]!;
      if (!forecast) continue;
      if (result.status === 'fulfilled') {
        if (result.value) addNwsSnow(forecast, mountain, result.value, now);
        continue;
      }
      console.error('no NWS forecast', mountain.id, result.reason);
      const [previous] = await loadSnowForecasts(env, [mountain.id]);
      if (previous) keepNwsSnow(forecast, previous.data, now);
    }
    return forecasts;
  });
}

export async function runSnowRefresh(env: Env, now: number): Promise<void> {
  await Promise.all([
    refresh(env, now, 'conditions', MOUNTAINS.filter((m) => m.snotel), (due) => fetchConditions(due, now)),
    refresh(env, now, 'snow_history', MOUNTAINS, fetchHistory),
  ]);
}

/** Refreshes the mountains that have waited longest. A failure is logged and leaves the stored data alone. */
async function refresh(
  env: Env,
  now: number,
  table: Table,
  mountains: Mountain[],
  load: (due: Mountain[]) => Promise<Map<string, object | null | undefined>>,
): Promise<void> {
  const due = await pickDue(env, now, table, mountains);
  if (due.length === 0) return;

  // Recorded before the fetch, so a run that is killed part way still moves to the back of the queue.
  await env.DB.prepare(
    `INSERT INTO ${table} (mountain_id, last_attempt_at) SELECT value, ? FROM json_each(?) WHERE true
     ON CONFLICT (mountain_id) DO UPDATE SET last_attempt_at = excluded.last_attempt_at`,
  )
    .bind(now, JSON.stringify(due.map((m) => m.id)))
    .run();

  let loaded;
  try {
    loaded = await load(due);
  } catch (err) {
    console.error(`refresh ${table} failed`, due.map((m) => m.id).join(), err);
    return;
  }
  if (loaded.size === 0) return;
  const update = env.DB.prepare(`UPDATE ${table} SET fetched_at = ?, data_json = ? WHERE mountain_id = ?`);
  await env.DB.batch([...loaded].map(([id, data]) => update.bind(now, data ? JSON.stringify(data) : null, id)));
}

async function pickDue(env: Env, now: number, table: Table, mountains: Mountain[]): Promise<Mountain[]> {
  const { results } = await env.DB.prepare(`SELECT mountain_id, fetched_at, last_attempt_at FROM ${table}`).all<{
    mountain_id: string;
    fetched_at: number | null;
    last_attempt_at: number;
  }>();
  const rows = new Map(results.map((r) => [r.mountain_id, r]));
  const lastAttempt = (m: Mountain) => rows.get(m.id)?.last_attempt_at ?? 0;
  return mountains
    .filter((m) => now - (rows.get(m.id)?.fetched_at ?? 0) >= MAX_AGE && now - lastAttempt(m) >= RETRY_AFTER)
    .sort((a, b) => lastAttempt(a) - lastAttempt(b))
    .slice(0, BATCH);
}
