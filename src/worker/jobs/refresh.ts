import type { Mountain } from '../../shared/types.ts';
import { MOUNTAINS } from '../../shared/mountains.ts';
import type { Env } from '../env.ts';
import { addNwsSnow, fetchNwsSnow, hasNws, type NwsSnow } from '../lib/nws.ts';
import { fetchForecasts } from '../lib/open-meteo.ts';
import { fetchConditions } from '../lib/snotel.ts';
import { fetchHistory } from '../lib/snow-history.ts';

// More than one per run goes over the CPU limit.
const BATCH = 1;
const RETRY_AFTER = 30 * 60;
/** Each job takes one mountain per run, so these leave room for every mountain: see "Refresh jobs" in docs/DESIGN.md. */
const MAX_AGE_HOURS = { forecasts: 3, conditions: 3, snow_history: 6, nws_snow: 5 };

type Table = keyof typeof MAX_AGE_HOURS;

export async function runForecastRefresh(env: Env, now: number): Promise<void> {
  await refresh(env, now, 'forecasts', MOUNTAINS, async (due) => {
    const [forecasts, { results }] = await Promise.all([
      fetchForecasts(due, now),
      env.DB.prepare('SELECT mountain_id, data_json FROM nws_snow WHERE data_json IS NOT NULL AND mountain_id IN (SELECT value FROM json_each(?))')
        .bind(JSON.stringify(due.map((m) => m.id)))
        .all<{ mountain_id: string; data_json: string }>(),
    ]);
    for (const { mountain_id, data_json } of results) {
      const forecast = forecasts.get(mountain_id);
      if (forecast) addNwsSnow(forecast, JSON.parse(data_json) as NwsSnow, now);
    }
    return forecasts;
  });
}

/** Takes turns, because reading the Weather Service's large answer needs a run of its own. */
export async function runStationOrNwsRefresh(env: Env, now: number): Promise<void> {
  await (Math.floor(now / 60) % 4 === 1 ? runSnowRefresh(env, now) : runNwsRefresh(env, now));
}

export async function runSnowRefresh(env: Env, now: number): Promise<void> {
  await Promise.all([
    refresh(env, now, 'conditions', MOUNTAINS.filter((m) => m.snotel), (due) => fetchConditions(due, now)),
    refresh(env, now, 'snow_history', MOUNTAINS, (due) => fetchHistory(due, now)),
  ]);
}

export async function runNwsRefresh(env: Env, now: number): Promise<void> {
  await refresh(env, now, 'nws_snow', MOUNTAINS.filter(hasNws), async (due) =>
    new Map(await Promise.all(due.map(async (m) => [m.id, await fetchNwsSnow(m)] as const))),
  );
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
    .filter((m) => now - (rows.get(m.id)?.fetched_at ?? 0) >= MAX_AGE_HOURS[table] * 3600 && now - lastAttempt(m) >= RETRY_AFTER)
    .sort((a, b) => lastAttempt(a) - lastAttempt(b))
    .slice(0, BATCH);
}
