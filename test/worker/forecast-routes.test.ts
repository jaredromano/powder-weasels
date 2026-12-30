import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { MountainDetail, MountainSummary } from '../../src/shared/types.ts';
import type { StoredForecast } from '../../src/worker/lib/forecast-store.ts';
import { forecastRoutes } from '../../src/worker/routes/forecast.ts';
import { mountain, storedForecast, useCatalog, utc } from './forecast-helpers.ts';

useCatalog([mountain('a'), mountain('b')]);
const FAR = { ...mountain('a').snotel!, distanceMi: 12 };

const NOW = utc('2026-12-29T19:00:00Z');
const MIDNIGHT = utc('2026-12-29T07:00:00Z');
const HOUR = 3600;

beforeEach(async () => {
  vi.useFakeTimers({ now: NOW * 1000, toFake: ['Date'] });
  await env.DB.batch(['forecasts', 'conditions', 'snow_history', 'digests'].map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
});
afterEach(() => void vi.useRealTimers());

const get = (path: string) => forecastRoutes.request(path, {}, env);
const detail = async () => (await (await get('/mountains/a')).json()) as MountainDetail;

const saveForecast = (data: StoredForecast, fetchedAt = NOW) =>
  env.DB.prepare('INSERT INTO forecasts (mountain_id, fetched_at, last_attempt_at, data_json) VALUES (?, ?, ?, ?)')
    .bind('a', fetchedAt, fetchedAt, JSON.stringify(data))
    .run();
const saveConditions = (observedAt: number, gainsIn = {}) =>
  env.DB.prepare('INSERT INTO conditions (mountain_id, fetched_at, last_attempt_at, data_json) VALUES (?, ?, ?, ?)')
    .bind('a', NOW, NOW, JSON.stringify({ observedAt: new Date(observedAt * 1000).toISOString(), depthIn: 30, gainsIn }))
    .run();

const WEEK = ['2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27', '2026-12-28'];
const gains = (inches: number[]) => Object.fromEntries(inches.map((v, i) => [WEEK[i], v]));
/** GFS gets these inches a day, ECMWF twice and GEM half, so GFS is the agreed amount. */
const saveHistory = (inches: (number | null)[]) => {
  const daily = {
    gfs: [...inches, 50],
    ecmwf: [...inches.map((v) => v && v * 2), 50],
    gem: [...inches.map((v) => v && v / 2), 50],
  };
  return env.DB.prepare('INSERT INTO snow_history (mountain_id, fetched_at, last_attempt_at, data_json) VALUES (?, ?, ?, ?)')
    .bind('a', NOW, NOW, JSON.stringify({ dates: [...WEEK, '2026-12-29'], snowIn: { base: daily, mid: daily, summit: daily } }))
    .run();
};
const listed = async () => ((await (await get('/mountains')).json()) as MountainSummary[])[0]!;

it('gives the last seven whole days, newest first, without today', async () => {
  await saveHistory([0, 0, 0, 2, 4, 0, 1]);
  await saveConditions(NOW - HOUR, gains([0, 0, 0, 5, 8, 0]));
  const { pastDays, conditions } = await detail();
  expect(pastDays.map((d) => [d.date, d.estimate!.summit.agreed, d.stationGainIn])).toEqual([
    ['2026-12-28', 1, null],
    ['2026-12-27', 0, 0],
    ['2026-12-26', 4, 8],
    ['2026-12-25', 2, 5],
    ['2026-12-24', 0, 0],
    ['2026-12-23', 0, 0],
    ['2026-12-22', 0, 0],
  ]);
  expect(conditions).not.toHaveProperty('gainsIn');
});

it('sums the past week from a near station with every day, else from the models', async () => {
  expect((await listed()).pastWeek).toBeNull();
  await saveHistory([0, 0, 0, 2, 4, 0, 1]);
  expect((await listed()).pastWeek).toEqual({ amountIn: 7, source: 'models' });

  await saveConditions(NOW - HOUR, gains([0, 0, 0, 5, 8, 0, 0]));
  expect((await listed()).pastWeek).toEqual({ amountIn: 13, source: 'station' });
  expect((await detail()).pastWeek).toEqual({ amountIn: 13, source: 'station' });

  await env.DB.prepare('DELETE FROM conditions').run();
  await saveConditions(NOW - HOUR, gains([0, 0, 0, 5, 8, 0]));
  expect((await listed()).pastWeek).toEqual({ amountIn: 7, source: 'models' });
});

it("doesn't use a far station or an incomplete week for the total", async () => {
  useCatalog([mountain('a', { snotel: FAR }), mountain('b')]);
  await saveConditions(NOW - HOUR, gains([0, 0, 0, 5, 8, 0, 0]));
  expect((await listed()).pastWeek).toBeNull();
  await saveHistory([0, 0, 0, 2, null, 0, 1]);
  expect((await listed()).pastWeek).toBeNull();
  useCatalog([mountain('a'), mountain('b')]);
});

it('works out past dates once per timezone', async () => {
  useCatalog([mountain('a', { timezone: 'Asia/Tokyo' }), mountain('b'), mountain('c')]);
  await saveHistory([1, 0, 0, 2, 4, 0, 1]);
  const formats = vi.spyOn(Intl, 'DateTimeFormat');
  // It is already the 30th in Tokyo, so the 29th counts and the 22nd doesn't.
  expect((await listed()).pastWeek).toEqual({ amountIn: 57, source: 'models' });
  expect(formats).toHaveBeenCalledTimes(2);
  formats.mockRestore();
  useCatalog([mountain('a'), mountain('b')]);
});

it('lists every mountain, with or without a forecast', async () => {
  await saveForecast(storedForecast(MIDNIGHT, 168, { gfs: 0.5, ecmwf: 0.25, gem: null }));
  await saveConditions(NOW - HOUR);
  const res = await get('/mountains');
  expect(res.headers.get('Cache-Control')).toBe('public, max-age=300');
  const [a, b] = (await res.json()) as MountainSummary[];
  expect(a).toMatchObject({ stale: false, forecastAt: '2026-12-29T19:00:00.000Z', conditions: { depthIn: 30 } });
  expect(a!.next![24]).toEqual({ byModel: { gfs: 12, ecmwf: 6, gem: null }, low: 6, high: 12, agreed: 6 });
  expect(a!.next![72].agreed).toBe(18);
  expect(b).toMatchObject({ mountain: { id: 'b' }, stale: true, forecastAt: null, next: null, conditions: null });
});

it('returns 404 for an unknown mountain', async () => {
  const res = await get('/mountains/nope');
  expect(res.status).toBe(404);
  expect(await res.json()).toMatchObject({ error: { code: 'not_found' } });
});

it('returns an empty detail before the first fetch', async () => {
  expect(await detail()).toMatchObject({ forecastAt: null, stale: true, next: null, nextByBand: null, days: [], digest: null });
});

it('gives whole-day totals for today and takes the median across models', async () => {
  await saveForecast(storedForecast(MIDNIGHT, 168, { gfs: 0.5, ecmwf: 0.25, gem: 0.125 }));
  const { days, next, nextByBand } = await detail();
  expect(days.map((d) => d.date)).toEqual([
    '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03', '2027-01-04',
  ]);
  expect(days[0]).toMatchObject({
    snow: { base: { agreed: 6 }, summit: { low: 3, high: 12, agreed: 6 } },
    summitHighF: 24,
    summitLowF: 24,
    summitMaxWindMph: 20,
    freezingLevelMaxFt: 5000,
  });
  expect(next).toEqual(nextByBand!.summit);
});

it('sums 23 hours on a spring DST day', async () => {
  vi.setSystemTime(utc('2027-03-14T18:00:00Z') * 1000);
  await saveForecast(storedForecast(utc('2027-03-14T07:00:00Z'), 167, { gfs: 1, ecmwf: 1, gem: 1 }));
  const { days } = await detail();
  expect(days.slice(0, 2).map((d) => d.snow.summit.agreed)).toEqual([23, 24]);
  expect(days).toHaveLength(7);
});

it('keeps a partly covered today but omits other uncovered days', async () => {
  await saveForecast(storedForecast(MIDNIGHT + 2 * HOUR, 22 + 24 + 23, { gfs: 1, ecmwf: 1, gem: 1 }));
  const { days } = await detail();
  expect(days.map((d) => [d.date, d.snow.summit.agreed])).toEqual([['2026-12-29', 22], ['2026-12-30', 24]]);
});

it('leaves a model with a missing hour out of that day', async () => {
  const data = storedForecast(MIDNIGHT, 168, { gfs: 1, ecmwf: 1, gem: 1 });
  data.snowIn.summit.gfs[30] = null;
  data.summitTempF.ecmwf[30] = null;
  data.freezingLevelFt[30] = null;
  await saveForecast(data);
  const [today, tomorrow] = (await detail()).days;
  expect(today!.snow.summit.byModel.gfs).toBe(24);
  expect(tomorrow!.snow.summit.byModel).toEqual({ gfs: null, ecmwf: 24, gem: 24 });
  expect(tomorrow).toMatchObject({ summitHighF: 25, freezingLevelMaxFt: null });
});

it('marks a forecast stale after 12 hours and hides readings from a long outage', async () => {
  await saveForecast(storedForecast(MIDNIGHT, 168), NOW - 12 * HOUR - 1);
  await saveConditions(NOW - 49 * HOUR);
  expect(await detail()).toMatchObject({ stale: true, conditions: null });
});

it("shows today's AI-written digest with the time of its forecast", async () => {
  const insert = env.DB.prepare(
    "INSERT OR REPLACE INTO digests (mountain_id, digest_date, text, source, fetched_at) VALUES ('a', ?, ?, ?, ?)",
  );
  await insert.bind('2026-12-28', 'old', 'gemini', NOW - 24 * HOUR).run();
  await insert.bind('2026-12-29', 'numbers', 'template', NOW).run();
  expect((await detail()).digest).toBeNull();
  await insert.bind('2026-12-29', 'new', 'gemini', NOW - 3 * HOUR).run();
  expect((await detail()).digest).toEqual({ text: 'new', forecastAt: '2026-12-29T16:00:00.000Z' });
});
