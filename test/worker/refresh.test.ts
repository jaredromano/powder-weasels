import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runRefresh } from '../../src/worker/jobs/refresh.ts';
import snotelFixture from './fixtures/snotel.json';
import { mountain, openMeteoHistory, openMeteoLocation, useCatalog, utc } from './forecast-helpers.ts';

useCatalog(['a', 'b', 'c', 'd'].map((id, i) => mountain(id, { lat: 40 + i, ...(id === 'd' && { snotel: null }) })));

const NOW = utc('2026-12-29T22:40:00Z');
const MIN = 60;
const upstream = vi.fn<typeof fetch>();
let openMeteo: (url: URL) => Response;
let history: (url: URL) => Response;
let snotel: () => Response;

const healthyForecast = (url: URL) =>
  Response.json(url.searchParams.get('latitude')!.split(',').map(() => openMeteoLocation(NOW)));

const healthyHistory = (url: URL) =>
  Response.json(url.searchParams.get('latitude')!.split(',').map(() => openMeteoHistory(['2026-12-28', '2026-12-29'], [2.54, 0])));

type Table = 'forecasts' | 'conditions' | 'snow_history';

beforeEach(async () => {
  await env.DB.batch(['forecasts', 'conditions', 'snow_history'].map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
  history = healthyHistory;
  openMeteo = healthyForecast;
  snotel = () => Response.json(snotelFixture);
  upstream.mockImplementation(async (input) => {
    const url = new URL(String(input));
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
const fetchedAt = async (table: Table = 'forecasts') =>
  Object.fromEntries((await rows(table)).map((r) => [r.id, r.fetched]));

it('refreshes three mountains per run with one request per queue, then the rest', async () => {
  await runRefresh(env, NOW);
  expect(upstream).toHaveBeenCalledTimes(3);
  expect(await fetchedAt()).toEqual({ a: NOW, b: NOW, c: NOW });
  expect(await fetchedAt('snow_history')).toEqual({ a: NOW, b: NOW, c: NOW });
  expect(await fetchedAt('conditions')).toEqual({ a: NOW, b: NOW, c: NOW });
  expect(JSON.parse((await rows('conditions'))[0]!.data!)).toMatchObject({ depthIn: 30 });

  await runRefresh(env, NOW + 10 * MIN);
  expect(await fetchedAt()).toEqual({ a: NOW, b: NOW, c: NOW, d: NOW + 10 * MIN });
  // Nothing was due at SNOTEL: d has no station.
  expect(upstream).toHaveBeenCalledTimes(5);

  await runRefresh(env, NOW + 20 * MIN);
  expect(upstream).toHaveBeenCalledTimes(5);
  await runRefresh(env, NOW + 180 * MIN);
  expect(await fetchedAt()).toMatchObject({ a: NOW + 180 * MIN, d: NOW + 10 * MIN });
});

it('keeps old data on a 429, moves on to other mountains and retries after 30 minutes', async () => {
  await runRefresh(env, NOW);
  const before = await rows('forecasts');

  const later = NOW + 200 * MIN;
  openMeteo = () => Response.json({ error: true, reason: 'Too many requests' }, { status: 429 });
  await runRefresh(env, later); // d first (never tried), then a and b
  const after = await rows('forecasts');
  expect(after.map((r) => [r.id, r.fetched, r.attempted])).toEqual([
    ['a', NOW, later],
    ['b', NOW, later],
    ['c', NOW, NOW],
    ['d', null, later],
  ]);
  expect(after[0]!.data).toBe(before[0]!.data);
  expect(await fetchedAt('conditions')).toMatchObject({ a: later });

  openMeteo = healthyForecast;
  await runRefresh(env, later + 10 * MIN);
  expect(await fetchedAt()).toEqual({ a: NOW, b: NOW, c: later + 10 * MIN, d: null });
  await runRefresh(env, later + 30 * MIN);
  expect(await fetchedAt()).toMatchObject({ a: later + 30 * MIN, b: later + 30 * MIN, d: later + 30 * MIN });
});

it('stores the good mountains when one comes back unusable', async () => {
  openMeteo = (url) =>
    Response.json(
      url.searchParams.get('latitude')!.split(',').map((lat) => (lat === '41' ? { hourly: {} } : openMeteoLocation(NOW))),
    );
  await runRefresh(env, NOW);
  expect((await rows('forecasts')).map((r) => [r.id, r.fetched, r.attempted])).toEqual([
    ['a', NOW, NOW],
    ['b', null, NOW],
    ['c', NOW, NOW],
  ]);
});

it('a SNOTEL failure keeps old conditions and does not affect forecasts', async () => {
  await runRefresh(env, NOW);
  snotel = () => new Response('<html>maintenance</html>');
  await runRefresh(env, NOW + 180 * MIN);
  expect((await rows('conditions'))[0]).toMatchObject({ fetched: NOW, attempted: NOW + 180 * MIN, data: expect.any(String) });
  expect(await fetchedAt()).toMatchObject({ a: NOW + 180 * MIN });
});

it('stores past snowfall in inches, and its failure does not affect forecasts', async () => {
  await runRefresh(env, NOW);
  const [first] = await rows('snow_history');
  const stored = JSON.parse(first!.data!);
  expect(stored.dates).toEqual(['2026-12-28', '2026-12-29']);
  expect(stored.snowIn.summit).toEqual({ gfs: [1, 0], ecmwf: [1, 0], gem: [1, 0] });

  history = () => new Response('busy', { status: 429 });
  await runRefresh(env, NOW + 180 * MIN);
  expect((await rows('snow_history'))[0]).toMatchObject({ fetched: NOW, attempted: NOW + 180 * MIN, data: first!.data });
  expect(await fetchedAt()).toMatchObject({ a: NOW + 180 * MIN });
});

it('clears conditions once a station goes quiet', async () => {
  await runRefresh(env, NOW);
  await runRefresh(env, NOW + 30 * 3600);
  expect((await rows('conditions'))[0]).toMatchObject({ fetched: NOW + 30 * 3600, data: null });
});

it('stores compact JSON', async () => {
  await runRefresh(env, NOW);
  expect((await rows('forecasts'))[0]!.data!.length).toBeLessThan(20_000);
});
