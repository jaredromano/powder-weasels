/// <reference types="vite/client" />
import { createScheduledController } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import worker from '../../src/worker/index.ts';
import { runForecastRefresh, runSnowRefresh } from '../../src/worker/jobs/refresh.ts';
import wranglerConfig from '../../wrangler.jsonc?raw';
import snotelFixture from './fixtures/snotel.json';
import { mountain, openMeteoHistory, openMeteoLocation, STORM_CM, useCatalog, utc } from './forecast-helpers.ts';

useCatalog(['a', 'b', 'c', 'd'].map((id, i) => mountain(id, { lat: 40 + i, ...(id === 'd' && { snotel: null }) })));

const NOW = utc('2026-12-29T22:40:00Z');
const MIN = 60;
const upstream = vi.fn<typeof fetch>();
let openMeteo: (url: URL) => Response;
let history: (url: URL) => Response;
let snotel: () => Response;
let nws: (url: URL) => Response;

const healthyForecast = (url: URL) =>
  Response.json(url.searchParams.get('latitude')!.split(',').map(() => openMeteoLocation(NOW)));

const healthyHistory = (url: URL) =>
  Response.json(url.searchParams.get('latitude')!.split(',').map(() => openMeteoHistory(['2026-12-28', '2026-12-29'], [STORM_CM, 0])));

const healthyNws = (url: URL) =>
  Response.json({
    properties: url.pathname.startsWith('/points/')
      ? { forecastGridData: 'https://api.weather.gov/gridpoints/SLC/1,2' }
      : {
          elevation: { unitCode: 'wmoUnit:m', value: 3000 },
          snowfallAmount: { uom: 'wmoUnit:mm', values: [{ validTime: '2026-12-29T18:00:00+00:00/P7D', value: 168 * 25.4 }] },
        },
  });

type Table = 'forecasts' | 'conditions' | 'snow_history';

beforeEach(async () => {
  await env.DB.batch(['forecasts', 'conditions', 'snow_history'].map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
  history = healthyHistory;
  openMeteo = healthyForecast;
  snotel = () => Response.json(snotelFixture);
  nws = healthyNws;
  upstream.mockImplementation(async (input) => {
    const url = new URL(String(input));
    if (url.hostname === 'api.weather.gov') return nws(url);
    return url.hostname !== 'api.open-meteo.com' ? snotel() : url.searchParams.has('daily') ? history(url) : openMeteo(url);
  });
  vi.stubGlobal('fetch', upstream);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  upstream.mockReset();
});

async function rows(table: Table) {
  const { results } = await env.DB.prepare(
    `SELECT mountain_id AS id, fetched_at AS fetched, last_attempt_at AS attempted, data_json AS data FROM ${table} ORDER BY mountain_id`,
  ).all<{ id: string; fetched: number | null; attempted: number; data: string | null }>();
  return results;
}
/** One run per mountain, all at the same time. */
const runAll = async (job: typeof runSnowRefresh, now: number) => {
  for (let i = 0; i < 4; i++) await job(env, now);
};
const fetchedAt = async (table: Table = 'forecasts') =>
  Object.fromEntries((await rows(table)).map((r) => [r.id, r.fetched]));

it('refreshes one mountain per run with few requests, the longest-waiting first', async () => {
  await runForecastRefresh(env, NOW);
  expect(upstream).toHaveBeenCalledTimes(4);
  expect(await fetchedAt()).toEqual({ a: NOW });
  await runSnowRefresh(env, NOW);
  expect(upstream).toHaveBeenCalledTimes(7);
  expect(await fetchedAt('snow_history')).toEqual({ a: NOW });
  expect(await fetchedAt('conditions')).toEqual({ a: NOW });
  expect(JSON.parse((await rows('conditions'))[0]!.data!)).toMatchObject({ depthIn: 30 });

  for (const minutes of [3, 6, 9]) {
    await runForecastRefresh(env, NOW + minutes * MIN);
    await runSnowRefresh(env, NOW + minutes * MIN);
  }
  expect(await fetchedAt()).toEqual({ a: NOW, b: NOW + 3 * MIN, c: NOW + 6 * MIN, d: NOW + 9 * MIN });
  // d has no station, so its run skipped SNOTEL.
  expect(await fetchedAt('conditions')).toEqual({ a: NOW, b: NOW + 3 * MIN, c: NOW + 6 * MIN });
  expect(upstream).toHaveBeenCalledTimes(26);

  await runForecastRefresh(env, NOW + 12 * MIN);
  await runSnowRefresh(env, NOW + 12 * MIN);
  expect(upstream).toHaveBeenCalledTimes(26);
  await runForecastRefresh(env, NOW + 180 * MIN);
  expect(await fetchedAt()).toMatchObject({ a: NOW + 180 * MIN, b: NOW + 3 * MIN });
});

it.each<[string, Table[]]>([
  ['*/2 * * * *', ['forecasts']],
  ['1-59/2 * * * *', ['conditions', 'snow_history']],
])('cron %s refreshes only %j', async (cron, tables) => {
  await worker.scheduled(createScheduledController({ cron, scheduledTime: NOW * 1000 }), env);
  const attempted = [];
  for (const table of ['forecasts', 'conditions', 'snow_history'] as const) if ((await rows(table)).length > 0) attempted.push(table);
  expect(attempted).toEqual(tables);
});

it('has a job for every cron in wrangler.jsonc', async () => {
  const crons = JSON.parse(/"crons": (\[.*\])/.exec(wranglerConfig)![1]!) as string[];
  expect(crons).toHaveLength(5);
  const prepare = vi.spyOn(env.DB, 'prepare');
  for (const cron of crons) {
    prepare.mockClear();
    await worker.scheduled(createScheduledController({ cron, scheduledTime: NOW * 1000 }), env);
    expect(prepare, cron).toHaveBeenCalled();
  }
});

it('keeps old data on a 429, moves on to other mountains and retries after 30 minutes', async () => {
  for (const minutes of [0, 3, 6, 9]) await runForecastRefresh(env, NOW + minutes * MIN);
  const before = await rows('forecasts');

  const later = NOW + 200 * MIN;
  openMeteo = () => Response.json({ error: true, reason: 'Too many requests' }, { status: 429 });
  await runForecastRefresh(env, later);
  const [a] = await rows('forecasts');
  expect(a).toEqual({ ...before[0], attempted: later });

  openMeteo = healthyForecast;
  for (const minutes of [3, 6, 9, 12]) await runForecastRefresh(env, later + minutes * MIN);
  expect(await fetchedAt()).toEqual({ a: NOW, b: later + 3 * MIN, c: later + 6 * MIN, d: later + 9 * MIN });
  await runForecastRefresh(env, later + 30 * MIN);
  expect(await fetchedAt()).toMatchObject({ a: later + 30 * MIN });
});

it('moves on when a mountain comes back unusable', async () => {
  openMeteo = (url) =>
    Response.json(
      url.searchParams.get('latitude')!.split(',').map((lat) => (lat === '41' ? { hourly: {} } : openMeteoLocation(NOW))),
    );
  await runAll(runForecastRefresh, NOW);
  expect((await rows('forecasts')).map((r) => [r.id, r.fetched, r.attempted])).toEqual([
    ['a', NOW, NOW],
    ['b', null, NOW],
    ['c', NOW, NOW],
    ['d', NOW, NOW],
  ]);
});

it('a SNOTEL failure keeps old conditions and does not affect past snowfall', async () => {
  await runAll(runSnowRefresh, NOW);
  snotel = () => new Response('<html>maintenance</html>');
  await runAll(runSnowRefresh, NOW + 180 * MIN);
  expect((await rows('conditions'))[0]).toMatchObject({ fetched: NOW, attempted: NOW + 180 * MIN, data: expect.any(String) });
  expect(await fetchedAt('snow_history')).toMatchObject({ a: NOW + 180 * MIN });
});

it('stores past snowfall in inches, and its failure does not affect conditions', async () => {
  await runAll(runSnowRefresh, NOW);
  const [first] = await rows('snow_history');
  const stored = JSON.parse(first!.data!);
  expect(stored.dates).toEqual(['2026-12-28', '2026-12-29']);
  expect(stored.snowIn.summit).toEqual({ gfs: [6.75, 0], ecmwf: [6.75, 0], gem: [6.75, 0] });

  history = () => new Response('busy', { status: 429 });
  await runAll(runSnowRefresh, NOW + 180 * MIN);
  expect((await rows('snow_history'))[0]).toMatchObject({ fetched: NOW, attempted: NOW + 180 * MIN, data: first!.data });
  expect(await fetchedAt('conditions')).toMatchObject({ a: NOW + 180 * MIN });
});

it('works out past snow from its own elevation, model and day', async () => {
  history = (url) =>
    Response.json(
      url.searchParams.get('latitude')!.split(',').map((_, i) => {
        const location = openMeteoHistory(['2026-12-28', '2026-12-29'], [STORM_CM, 4 * STORM_CM], [0, -10, -10][i % 3]);
        return { daily: { ...location.daily, temperature_2m_mean_gem_seamless: [0, 0] } };
      }),
    );
  await runAll(runSnowRefresh, NOW);
  const { snowIn } = JSON.parse((await rows('snow_history'))[0]!.data!);
  expect(snowIn.summit.gfs).toEqual([6.75, 20.46]);
  expect(snowIn.summit.gem).toEqual([4.65, 14.1]);
  expect(snowIn.base.gfs).toEqual([4.65, 14.1]);
});

it('stores the Weather Service forecast, and keeps it when the service fails', async () => {
  const stored = async () => JSON.parse((await rows('forecasts'))[0]!.data!).snowIn.summit;
  await runForecastRefresh(env, NOW);
  const { nws: first } = await stored();
  expect(first.at(-1)).toBe(1);
  nws = () => new Response('busy', { status: 500 });
  await runAll(runForecastRefresh, NOW + 180 * MIN);
  expect(await fetchedAt()).toMatchObject({ a: NOW + 180 * MIN });
  expect((await stored()).nws).toEqual(first);
});

it('makes past snow heavier on warm days', async () => {
  history = (url) => Response.json(url.searchParams.get('latitude')!.split(',').map(() => openMeteoHistory(['2026-12-28'], [STORM_CM], 0)));
  await runAll(runSnowRefresh, NOW);
  expect(JSON.parse((await rows('snow_history'))[0]!.data!).snowIn.summit.gfs).toEqual([4.65]);
});

it('clears conditions once a station goes quiet', async () => {
  await runAll(runSnowRefresh, NOW);
  await runAll(runSnowRefresh, NOW + 30 * 3600);
  expect((await rows('conditions'))[0]).toMatchObject({ fetched: NOW + 30 * 3600, data: null });
});

it('stores compact JSON', async () => {
  await runForecastRefresh(env, NOW);
  expect((await rows('forecasts'))[0]!.data!.length).toBeLessThan(30_000);
});
