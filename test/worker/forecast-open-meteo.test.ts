import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { snowRange } from '../../src/worker/lib/forecast-store.ts';
import { fetchForecasts } from '../../src/worker/lib/open-meteo.ts';
import fixture from './fixtures/open-meteo.json';
import { mountain, openMeteoLocation, utc } from './forecast-helpers.ts';

const NOW = utc('2026-12-29T18:20:00Z');
const MIDNIGHT = utc('2026-12-29T07:00:00Z'); // Denver
const HOUR = 3600;
const upstream = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubGlobal('fetch', upstream);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  upstream.mockReset();
});

const respond = (body: unknown) => upstream.mockResolvedValue(Response.json(body));
const threeBands = (location: ReturnType<typeof openMeteoLocation>) => [location, location, location];

it('asks for every band at its own elevation in metres, for hours covering every local day', async () => {
  respond([...threeBands(openMeteoLocation(NOW)), ...threeBands(openMeteoLocation(NOW))]);
  await fetchForecasts([mountain('a'), mountain('b', { lat: 39, timezone: 'America/New_York', elevationFt: { base: 1000, mid: 2000, summit: 3000 } })], NOW);
  const params = new URL(String(upstream.mock.calls[0]![0])).searchParams;
  expect(params.get('latitude')).toBe('40.5,40.5,40.5,39,39,39');
  expect(params.get('elevation')).toBe('2438,2896,3353,305,610,914');
  expect(params.get('start_hour')).toBe('2026-12-29T05:00');
  expect(params.get('end_hour')).toBe('2027-01-05T07:00');
  expect(upstream).toHaveBeenCalledTimes(1);
});

it('moves snowfall to the hour it fell in and leaves instant readings on their stamp', async () => {
  const at = MIDNIGHT + 10 * HOUR;
  respond(
    threeBands(
      openMeteoLocation(NOW, {
        snowCm: (t) => (t === at ? 2.54 : 0),
        tempC: (t) => (t === at ? 10 : 0),
        windKmh: (t) => (t === at ? 16.09344 : 0),
      }),
    ),
  );
  const data = (await fetchForecasts([mountain('a')], NOW)).get('a')!;
  expect(data.startHour).toBe(MIDNIGHT);
  expect(data.snowIn.summit.gfs.slice(8, 12)).toEqual([0, 1, 0, 0]);
  expect(data.summitTempF.gem.slice(9, 12)).toEqual([32, 50, 32]);
  expect(data.summitWindMph.ecmwf.slice(9, 12)).toEqual([0, 10, 0]);
  expect(data.freezingLevelFt[0]).toBe(3281);
});

it.each([
  ['winter', '2026-12-29T18:20:00Z', 168],
  ['late evening, when UTC is a day ahead', '2026-12-30T06:59:00Z', 168],
  ['spring DST', '2027-03-12T18:00:00Z', 167],
  ['autumn DST', '2027-11-05T18:00:00Z', 169],
])('stores seven whole local days: %s', async (_, iso, hours) => {
  respond(threeBands(openMeteoLocation(utc(iso), { snowCm: () => 2.54 })));
  const data = (await fetchForecasts([mountain('a')], utc(iso))).get('a')!;
  expect(data.snowIn.summit.gfs).toHaveLength(hours);
  expect(snowRange(data, 'summit', data.startHour, data.startHour + hours * HOUR).agreed).toBe(hours);
});

it('turns missing hours and missing models into nulls', async () => {
  const location = openMeteoLocation(NOW);
  const gap = location.hourly.time!.indexOf(MIDNIGHT + 5 * HOUR);
  for (const values of Object.values(location.hourly)) values.splice(gap, 1);
  delete location.hourly.snowfall_gem_seamless;
  respond(threeBands(location));
  const data = (await fetchForecasts([mountain('a')], NOW)).get('a')!;
  expect(data.snowIn.base.gfs.slice(3, 6)).toEqual([0, null, 0]);
  expect(data.snowIn.base.gem.every((v) => v === null)).toBe(true);
});

it('reads a recorded response', async () => {
  respond([fixture[0], fixture[0], fixture[1]]);
  const now = utc('2026-12-28T21:00:00Z');
  const data = (await fetchForecasts([mountain('a')], now)).get('a')!;
  const i = (fixture[1]!.hourly.time[0]! - data.startHour) / HOUR;
  const expected = fixture[1]!.hourly.temperature_2m_gem_seamless.map((c) => Math.round((c * 1.8 + 32) * 10) / 10);
  expect(data.summitTempF.gem.slice(i - 1, i + 5)).toEqual([null, ...expected, null]);
});

it('drops one unusable mountain and keeps the others', async () => {
  const good = openMeteoLocation(NOW);
  const empty = openMeteoLocation(NOW, { snowCm: () => null });
  respond([good, good, empty, ...threeBands(good), good, null, good]);
  const result = await fetchForecasts([mountain('empty'), mountain('good'), mountain('null')], NOW);
  expect([...result.keys()]).toEqual(['good']);
});

it.each([
  ['a single object where several were asked for', () => Response.json(openMeteoLocation(NOW))],
  ['a short list', () => Response.json([openMeteoLocation(NOW)])],
  ['JSON cut off', () => new Response('[{"hourly":')],
  ['an HTML page', () => new Response('<html>')],
  ['a 429', () => Response.json({ error: true, reason: 'limit' }, { status: 429 })],
])('rejects %s', async (_, response) => {
  upstream.mockResolvedValue(response());
  await expect(fetchForecasts([mountain('a')], NOW)).rejects.toThrow();
});
