import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { GroupTotals, MountainDetail, MountainSummary } from '../../src/shared/types.ts';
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
const totals = ({ days1to5, days6to10 }: GroupTotals) => [days1to5.agreed, days6to10.agreed];
const detail = async () => (await (await get('/v2/mountains/a')).json()) as MountainDetail;

const saveForecast = (data: StoredForecast, fetchedAt = NOW) =>
  env.DB.prepare('INSERT INTO forecasts (mountain_id, fetched_at, last_attempt_at, data_json) VALUES (?, ?, ?, ?)')
    .bind('a', fetchedAt, fetchedAt, JSON.stringify(data))
    .run();
const saveConditions = (observedAt: number, gainsIn = {}, gainToday: { date: string; gainIn: number } | null = null, more = {}) =>
  env.DB.prepare('INSERT INTO conditions (mountain_id, fetched_at, last_attempt_at, data_json) VALUES (?, ?, ?, ?)')
    .bind('a', NOW, NOW, JSON.stringify({ observedAt: new Date(observedAt * 1000).toISOString(), depthIn: 30, gainsIn, gainToday, ...more }))
    .run();

const PAST = Array.from({ length: 10 }, (_, i) => `2026-12-${19 + i}`);
const gains = (inches: number[]) => Object.fromEntries(inches.map((v, i) => [PAST[i], v]));
/** GFS gets these inches a day, ECMWF twice and GEM half, so GFS is the agreed amount. */
const saveHistory = (inches: (number | null)[]) => {
  const daily = {
    gfs: [...inches, 50],
    ecmwf: [...inches.map((v) => v && v * 2), 50],
    gem: [...inches.map((v) => v && v / 2), 50],
  };
  return env.DB.prepare('INSERT INTO snow_history (mountain_id, fetched_at, last_attempt_at, data_json) VALUES (?, ?, ?, ?)')
    .bind('a', NOW, NOW, JSON.stringify({ dates: [...PAST, '2026-12-29'], snowIn: { base: daily, mid: daily, summit: daily } }))
    .run();
};
const listed = async () => ((await (await get('/v2/mountains')).json()) as MountainSummary[])[0]!;

const replaceConditions = async (...args: Parameters<typeof saveConditions>) => {
  await env.DB.prepare('DELETE FROM conditions').run();
  await saveConditions(...args);
};
const groups = async () => {
  const { days6to10, days1to5 } = (await listed()).recent.groups;
  return [days6to10, days1to5].map(({ source, totalIn, days }) => [source, totalIn, days.map((d) => d.amountIn)]);
};

it('gives the last ten whole days, newest first, without today', async () => {
  await saveHistory([1, 0, 0, 0, 0, 0, 2, 4, 0, 1]);
  await saveConditions(NOW - HOUR, gains([3, 0, 0, 0, 0, 0, 5, 8, 0]));
  const { pastDays, conditions } = await detail();
  expect(pastDays.map((d) => d.date)).toEqual(PAST.toReversed());
  expect(pastDays.map((d) => d.estimate!.summit.agreed)).toEqual([1, 0, 4, 2, 0, 0, 0, 0, 0, 1]);
  expect(pastDays.map((d) => d.stationGainIn)).toEqual([null, 0, 8, 5, 0, 0, 0, 0, 0, 3]);
  expect(conditions).not.toHaveProperty('gainsIn');
  expect(conditions).not.toHaveProperty('gainToday');
});

it('takes each half from a near station with every day, else from the models', async () => {
  expect(await groups()).toEqual(Array(2).fill(['models', null, Array(5).fill(null)]));
  await saveHistory([1, 0, 0, 0, 2, 0, 2, 4, 0, 1]);
  const models = [['models', 3, [1, 0, 0, 0, 2]], ['models', 7, [0, 2, 4, 0, 1]]];
  expect(await groups()).toEqual(models);

  await saveConditions(NOW - HOUR, gains([3, 0, 0, 0, 1, 0, 5, 8, 0, 0]));
  const station = [['station', 4, [3, 0, 0, 0, 1]], ['station', 13, [0, 5, 8, 0, 0]]];
  expect(await groups()).toEqual(station);
  expect((await listed()).recent.groups.days1to5.days.map((d) => d.date)).toEqual(PAST.slice(5));
  expect((await detail()).recent).toEqual((await listed()).recent);

  await replaceConditions(NOW - HOUR, gains([3, 0, 0, 0, 1, 0, 5, 8, 0]));
  expect(await groups()).toEqual([station[0], models[1]]);
});

it("doesn't use a far station or an incomplete half for the total", async () => {
  useCatalog([mountain('a', { snotel: FAR }), mountain('b')]);
  await saveConditions(NOW - HOUR, gains(Array(10).fill(5)), null, { depthChange24hIn: 5 });
  expect((await listed()).recent.last24h).toBeNull();
  await saveHistory([0, 0, 0, 0, 0, 0, 2, null, 0, 1]);
  expect(await groups()).toEqual([['models', 0, [0, 0, 0, 0, 0]], ['models', null, [0, 2, null, 0, 1]]]);
  useCatalog([mountain('a'), mountain('b')]);
});

it('distrusts a station that shows nothing on a day every model has real snow', async () => {
  // GEM has half the agreed amount.
  await saveHistory([12, 0, 0, 0, 0, 11.8, 0, 0, 0, 0]);
  await saveConditions(NOW - HOUR, gains(Array(10).fill(0)));
  expect(await groups()).toEqual([['models', 12, [12, 0, 0, 0, 0]], ['station', 0, [0, 0, 0, 0, 0]]]);
  await replaceConditions(NOW - HOUR, gains([1, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
  expect((await groups())[0]).toEqual(['station', 1, [1, 0, 0, 0, 0]]);
});

it('counts the Weather Service only for the next 5 days, so no day beats its total', async () => {
  const data = storedForecast(MIDNIGHT - 24 * HOUR, 264, { gfs: 0.5, ecmwf: 0.125, gem: 0 });
  data.snowIn.summit.nws = Array<number>(200).fill(0.25);
  await saveForecast(data);
  const { outlook, recent, todaySoFar } = await detail();
  expect(outlook!.days.map((d) => d.snow.byModel.nws)).toEqual([3, 6, 6, 6, 6, ...Array(5).fill(undefined)]);
  expect(totals(outlook!.totals)).toEqual([27, 15]);
  expect(recent.last24h).toEqual({ amountIn: 3, source: 'models' });
  expect(todaySoFar.estimate!.summit).toMatchObject({ byModel: { gfs: 6, ecmwf: 1.5, gem: 0 }, agreed: 1.5 });
  expect((await listed()).outlook).toEqual(outlook);
});

it('takes the last 24 hours from a near station with a recent reading, else from the models', async () => {
  const last24h = async () => (await listed()).recent.last24h;
  await saveForecast(storedForecast(MIDNIGHT - 24 * HOUR, 264, { gfs: 0.25, ecmwf: 0.125, gem: 0.5 }));
  expect(await last24h()).toEqual({ amountIn: 6, source: 'models' });
  await saveConditions(NOW - 6 * HOUR, {}, null, { depthChange24hIn: 9 });
  expect(await last24h()).toEqual({ amountIn: 9, source: 'station' });
  expect((await detail()).recent.last24h).toEqual({ amountIn: 9, source: 'station' });
  await replaceConditions(NOW - HOUR, {}, null, { depthChange24hIn: -2 });
  expect(await last24h()).toEqual({ amountIn: 0, source: 'station' });
  await replaceConditions(NOW - 7 * HOUR, {}, null, { depthChange24hIn: 9 });
  expect(await last24h()).toEqual({ amountIn: 6, source: 'models' });
  await replaceConditions(NOW - HOUR, {}, null, { depthChange24hIn: null });
  expect(await last24h()).toEqual({ amountIn: 6, source: 'models' });
});

it('distrusts a station that lost depth while every model shows a storm', async () => {
  await saveForecast(storedForecast(MIDNIGHT - 24 * HOUR, 264, { gfs: 0.5, ecmwf: 0.25, gem: 1 }));
  await saveConditions(NOW - HOUR, {}, null, { depthChange24hIn: -10 });
  expect((await listed()).recent.last24h).toEqual({ amountIn: 12, source: 'models' });
});

it('works out past dates in each timezone, without making a date format for every answer', async () => {
  useCatalog([mountain('a', { timezone: 'Asia/Tokyo' }), mountain('b'), mountain('c')]);
  await saveHistory([9, 0, 0, 0, 0, 1, 2, 4, 0, 1]);
  await groups();
  const formats = vi.spyOn(Intl, 'DateTimeFormat');
  // It is already the 30th in Tokyo, so the 29th counts and the 19th doesn't.
  expect(await groups()).toEqual([['models', 1, [0, 0, 0, 0, 1]], ['models', 57, [2, 4, 0, 1, 50]]]);
  expect(formats).not.toHaveBeenCalled();
  formats.mockRestore();
  useCatalog([mountain('a'), mountain('b')]);
});

it('lists every mountain, with or without a forecast', async () => {
  await saveForecast(storedForecast(MIDNIGHT, 240, { gfs: 0.5, ecmwf: 0.25, gem: null }));
  await saveConditions(NOW - HOUR);
  const res = await get('/v2/mountains');
  expect(res.headers.get('Cache-Control')).toBe('public, max-age=60');
  expect(res.headers.get('Content-Type')).toBe('application/json');
  const [a, b] = (await res.json()) as MountainSummary[];
  expect(a).toMatchObject({ stale: false, forecastAt: '2026-12-29T19:00:00.000Z', conditions: { depthIn: 30 } });
  expect(a!.outlook!.days[0]).toEqual({
    date: '2026-12-29',
    snow: { byModel: { gfs: 6, ecmwf: 3, gem: null }, low: 3, high: 6, agreed: 3 },
  });
  expect(a!.outlook!.days.map((d) => d.snow.agreed)).toEqual([3, 6, 6, 6, 6, 6, 6, 6, 6, 6]);
  expect(totals(a!.outlook!.totals)).toEqual([27, 30]);
  expect(b).toMatchObject({ mountain: { id: 'b' }, stale: true, forecastAt: null, outlook: null, conditions: null });
});

it('returns 404 for an unknown mountain', async () => {
  const res = await get('/v2/mountains/nope');
  expect(res.status).toBe(404);
  expect(await res.json()).toMatchObject({ error: { code: 'not_found' } });
});

it('returns an empty detail before the first fetch', async () => {
  expect(await detail()).toMatchObject({
    forecastAt: null,
    stale: true,
    outlook: null,
    nextByBand: null,
    totalsByBand: null,
    days: [],
    todaySoFar: { date: '2026-12-29', estimate: null, stationGainIn: null },
    digest: null,
  });
});

it('counts snow for today from now and its weather for the whole day', async () => {
  const data = storedForecast(MIDNIGHT, 240, { gfs: 0.5, ecmwf: 0.25, gem: 0.125 });
  for (const temps of Object.values(data.summitTempF)) temps[3] = 5;
  await saveForecast(data);
  vi.setSystemTime((NOW + HOUR / 2) * 1000);
  const { days, outlook, nextByBand, totalsByBand, todaySoFar } = await detail();
  expect(days.map((d) => d.date)).toEqual([
    '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02',
    '2027-01-03', '2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07',
  ]);
  expect(days[0]).toMatchObject({
    snow: { base: { agreed: 2.875 }, summit: { low: 1.438, high: 5.75, agreed: 2.875 } },
    summitHighF: 24,
    summitLowF: 5,
    summitMaxWindMph: 20,
    freezingLevelMaxFt: 5000,
  });
  expect(todaySoFar).toMatchObject({ date: '2026-12-29', estimate: { base: { agreed: 3.125 }, summit: { high: 6.25 } } });
  expect(outlook).toEqual({ days: days.map((d) => ({ date: d.date, snow: d.snow.summit })), totals: totalsByBand!.summit });
  expect(totals(totalsByBand!.mid)).toEqual([26.875, 30]);
  expect(nextByBand!.summit[24].agreed).toBe(6);
});

it('ranks group totals by model, not by adding up the days', async () => {
  const data = storedForecast(MIDNIGHT, 240);
  // The same 10" storm, a day apart.
  data.snowIn.summit.gfs[30] = 10;
  data.snowIn.summit.ecmwf[54] = 10;
  await saveForecast(data);
  const { days, totals: groups } = (await listed()).outlook!;
  expect(days.map((d) => d.snow.agreed)).toEqual(Array(10).fill(0));
  expect(totals(groups)).toEqual([10, 0]);
});

it.each([
  ['spring', '2027-03-13T19:00:00Z', '2027-03-13T07:00:00Z', 239, 23],
  ['autumn', '2027-11-06T18:00:00Z', '2027-11-06T06:00:00Z', 241, 25],
])('counts every hour once when the clocks change in %s', async (_, now, midnight, hours, changeDay) => {
  vi.setSystemTime(utc(now) * 1000);
  await saveForecast(storedForecast(utc(midnight), hours, { gfs: 1, ecmwf: 1, gem: 1 }));
  const { days, totalsByBand } = await detail();
  expect(days.map((d) => d.snow.summit.agreed)).toEqual([12, changeDay, 24, 24, 24, 24, 24, 24, 24, 24]);
  expect(totals(totalsByBand!.summit)).toEqual([84 + changeDay, 120]);
});

it('has no amount for the tenth day between midnight and the next refresh', async () => {
  await saveForecast(storedForecast(MIDNIGHT - 24 * HOUR, 240, { gfs: 1, ecmwf: 1, gem: 1 }));
  const none = { byModel: { gfs: null, ecmwf: null, gem: null }, low: null, high: null, agreed: null };
  const { days, totalsByBand } = await detail();
  expect(days).toHaveLength(10);
  expect(days[8]).toMatchObject({ snow: { summit: { agreed: 24 } }, summitHighF: 24 });
  expect(days[9]).toEqual({
    date: '2027-01-07',
    snow: { base: none, mid: none, summit: none },
    summitHighF: null,
    summitLowF: null,
    summitMaxWindMph: null,
    freezingLevelMaxFt: null,
  });
  expect(totals(totalsByBand!.summit)).toEqual([108, null]);
  expect((await listed()).outlook!.days[9]!.snow).toEqual(none);
});

it('rests on GFS and ECMWF once GEM ends partway through the tenth day', async () => {
  const data = storedForecast(MIDNIGHT, 240, { gfs: 0.5, ecmwf: 0.25, gem: 1 });
  data.snowIn.summit.gem.fill(null, 228);
  await saveForecast(data);
  const { days, totals: groups } = (await listed()).outlook!;
  expect(days[8]!.snow.agreed).toBe(12);
  expect(days[9]!.snow).toEqual({ byModel: { gfs: 12, ecmwf: 6, gem: null }, low: 6, high: 12, agreed: 6 });
  expect(groups.days6to10.agreed).toBe(30);
  expect(groups.days1to5.agreed).toBe(54);
});

it("keeps today's station gain out of the past days, also after midnight", async () => {
  const evening = utc('2026-12-30T06:00:00Z');
  vi.setSystemTime(evening * 1000);
  await saveConditions(evening, gains([0, 0, 0, 0, 0, 0, 5, 8, 0, 0]), { date: '2026-12-29', gainIn: 4 });
  const today = await detail();
  expect(today.todaySoFar.stationGainIn).toBe(4);
  expect(today.recent.groups.days1to5).toMatchObject({ totalIn: 13, source: 'station' });

  vi.setSystemTime(utc('2026-12-30T07:30:00Z') * 1000);
  const { todaySoFar, pastDays, recent } = await detail();
  expect(todaySoFar).toMatchObject({ date: '2026-12-30', stationGainIn: null });
  expect(pastDays[0]).toMatchObject({ date: '2026-12-29', stationGainIn: null });
  expect(recent.groups.days1to5).toMatchObject({ totalIn: null, source: 'models' });
});

it("drops today's station gain when the last depth reading is hours old", async () => {
  await saveConditions(NOW - 7 * HOUR, {}, { date: '2026-12-29', gainIn: 0 });
  expect((await detail()).todaySoFar.stationGainIn).toBeNull();
});

it('leaves a model with a missing hour out of that day', async () => {
  const data = storedForecast(MIDNIGHT, 240, { gfs: 1, ecmwf: 1, gem: 1 });
  data.snowIn.summit.gfs[30] = null;
  data.summitTempF.ecmwf[30] = null;
  data.freezingLevelFt[30] = null;
  await saveForecast(data);
  const [today, tomorrow] = (await detail()).days;
  expect(today!.snow.summit.byModel.gfs).toBe(12);
  expect(tomorrow!.snow.summit.byModel).toEqual({ gfs: null, ecmwf: 24, gem: 24 });
  expect(tomorrow).toMatchObject({ summitHighF: 25, freezingLevelMaxFt: null });
});

it('marks a forecast stale after 12 hours and hides readings from a long outage', async () => {
  await saveForecast(storedForecast(MIDNIGHT, 240), NOW - 12 * HOUR - 1);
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

it('no longer answers apps that expect the first shape', async () => {
  expect((await get('/mountains')).status).toBe(404);
});
