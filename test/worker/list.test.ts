import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { MountainSummary } from '../../src/shared/types.ts';
import { runList } from '../../src/worker/jobs/list.ts';
import { forecastRoutes } from '../../src/worker/routes/forecast.ts';
import { mountain, storedForecast, useCatalog, utc } from './forecast-helpers.ts';

const IDS = ['a', 'b', 'c', 'd', 'e'];
useCatalog(IDS.map((id) => mountain(id, id === 'e' ? { timezone: 'America/Los_Angeles' } : {})));

const MIN = 60;
const MIDNIGHT = utc('2026-12-30T07:00:00Z'); // in Denver
const EVENING = MIDNIGHT - 5 * 3600;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  await env.DB.batch(['forecasts', 'list_rows'].map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
  for (const [i, id] of IDS.entries()) {
    const start = MIDNIGHT - 48 * 3600 + (id === 'e' ? 3600 : 0);
    await env.DB.prepare('INSERT INTO forecasts (mountain_id, fetched_at, last_attempt_at, data_json) VALUES (?, ?, 0, ?)')
      .bind(id, EVENING, JSON.stringify(storedForecast(start, 264, { gfs: 0.5, ecmwf: 0.25, gem: i / 8 })))
      .run();
  }
});
afterEach(() => void vi.useRealTimers());

/** The answer at a time, and whether every mountain was ready. */
async function visit(at: number) {
  vi.setSystemTime(at * 1000);
  const batch = vi.spyOn(env.DB, 'batch');
  const text = await (await forecastRoutes.request('/v2/mountains', {}, env)).text();
  const ready = batch.mock.calls.length === 0;
  batch.mockRestore();
  return { list: JSON.parse(text) as MountainSummary[], ready };
}
const visitWithoutRows = async (at: number) => {
  await env.DB.prepare('DELETE FROM list_rows').run();
  return (await visit(at)).list;
};
const run = async (from: number, minutes: number) => {
  for (let i = 0; i < minutes; i++) await runList(env, from + i * MIN);
};
const firstDays = (list: MountainSummary[]) => list.map((m) => m.outlook!.days[0]!.date.slice(-2)).join();

it('serves the same answer from saved rows as when it is worked out on request', async () => {
  const live = await visit(EVENING);
  expect(live.ready).toBe(false);
  expect(live.list.map((m) => m.mountain.id)).toEqual(IDS);
  // Each run covers the next quarter: a and b, c and d, e, and none.
  await run(EVENING, 4);
  const saved = await visit(EVENING + 3 * MIN);
  expect(saved.ready).toBe(true);
  expect(saved.list.map((m) => m.mountain.id)).toEqual(IDS);
  expect(saved.list.slice(0, 2)).toEqual(live.list.slice(0, 2));
  expect(saved.list.slice(2, 4)).toEqual((await visitWithoutRows(EVENING + MIN)).slice(2, 4));
});

it('never shows a day that is over', async () => {
  await run(MIDNIGHT - 4 * MIN, 4);
  expect(await visit(MIDNIGHT - 1)).toMatchObject({ ready: true });
  const after = await visit(MIDNIGHT);
  // Only the one in Los Angeles is still in the 29th.
  expect(firstDays(after.list)).toBe('30,30,30,30,29');
  expect(after.ready).toBe(false);
  await run(MIDNIGHT, 4);
  const later = await visit(MIDNIGHT + 4 * MIN);
  expect(later.ready).toBe(true);
  expect(firstDays(later.list)).toBe('30,30,30,30,29');
});

it('works out the rows itself when the job has stopped, or they are from another release', async () => {
  await run(EVENING, 4);
  expect((await visit(EVENING + 9 * MIN)).ready).toBe(true);
  expect((await visit(EVENING + 14 * MIN)).ready).toBe(false);

  await run(EVENING, 4);
  await env.DB.prepare("UPDATE list_rows SET version = version - 1, summary_json = '{}'").run();
  const { list, ready } = await visit(EVENING + 4 * MIN);
  expect(ready).toBe(false);
  expect(list.map((m) => m.mountain.id)).toEqual(IDS);
});
