import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { snowRange } from '../../src/worker/lib/forecast-store.ts';
import { fetchForecasts } from '../../src/worker/lib/open-meteo.ts';
import fixture from './fixtures/open-meteo.json';
import { mountain, openMeteoLocation, STORM_CM, utc } from './forecast-helpers.ts';

const NOW = utc('2026-12-29T18:20:00Z');
const MIDNIGHT = utc('2026-12-28T07:00:00Z'); // Yesterday in Denver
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

/** The weather request asks for each mountain's summit only, which is every third location. */
const respond = (body: unknown[]) =>
  upstream.mockImplementation(async (url) =>
    Response.json(new URL(String(url)).searchParams.get('hourly') === 'snowfall' ? body : body.filter((_, i) => i % 3 === 2)),
  );
const threeBands = (location: ReturnType<typeof openMeteoLocation>) => [location, location, location];

it('asks for every band at its own elevation in metres, for hours covering every local day', async () => {
  respond([...threeBands(openMeteoLocation(NOW)), ...threeBands(openMeteoLocation(NOW))]);
  await fetchForecasts([mountain('a'), mountain('b', { lat: 39, timezone: 'America/New_York', elevationFt: { base: 1000, mid: 2000, summit: 3000 } })], NOW);
  const params = new URL(String(upstream.mock.calls[0]![0])).searchParams;
  expect(params.get('latitude')).toBe('40.5,40.5,40.5,39,39,39');
  expect(params.get('elevation')).toBe('2438,2896,3353,305,610,914');
  expect(params.get('start_hour')).toBe('2026-12-28T05:00');
  expect(params.get('end_hour')).toBe('2027-01-08T07:00');
  const weather = new URL(String(upstream.mock.calls[1]![0])).searchParams;
  expect(weather.get('elevation')).toBe('3353,914');
  expect(weather.get('hourly')).toBe('temperature_2m,wind_speed_10m,freezing_level_height');
  expect(upstream).toHaveBeenCalledTimes(2);
});

it('moves snowfall to the hour it fell in and leaves instant readings on their stamp', async () => {
  const at = MIDNIGHT + 10 * HOUR;
  respond(
    threeBands(
      openMeteoLocation(NOW, {
        snowCm: (t) => (t === at ? STORM_CM : 0),
        tempC: (t) => (t === at ? 0 : -10),
        windKmh: (t) => (t === at ? 16.09344 : 0),
      }),
    ),
  );
  const data = (await fetchForecasts([mountain('a')], NOW)).get('a')!;
  expect(data.startHour).toBe(MIDNIGHT);
  expect(data.snowIn.summit.gfs.slice(8, 12)).toEqual([0, 6.75, 0, 0]);
  expect(data.summitTempF.gem.slice(9, 12)).toEqual([14, 32, 14]);
  expect(data.summitWindMph.ecmwf.slice(9, 12)).toEqual([0, 10, 0]);
  expect(data.freezingLevelFt[0]).toBe(3281);
});

/** Water in inches falling at 2 pm Denver time today. */
const waterAt2pm = (inches: number) => (t: number) => (t === MIDNIGHT + 39 * HOUR ? inches * 7 * 2.54 : 0);

it.each([
  ['cold inland snow is fluffy', { lon: -106 }, -10, 0.5, 6.75],
  ['wetter near the Pacific', { lon: -121.5 }, -10, 0.5, 6.75 * 0.85],
  ['wetter in the East', { lon: -72 }, -10, 0.5, 6.75 * 0.85],
  ['near freezing it is heavy', { lon: -106 }, 0, 0.5, 4.65],
  ['a thaw stops at 5:1', { lon: -106 }, 12, 0.5, 2.5],
  ['an unknown temperature counts as 28°F', { lon: -106 }, null, 0.5, 5.21],
  ['a deep day packs down', { lon: -106 }, -10, 2, 2 * 13.5 * 4 ** -0.2],
  ['a light day is only so fluffy', { lon: -106 }, -10, 0.01, 0.01 * 13.5 * 1.3],
])('%s', async (_, where, tempC, water, inches) => {
  respond(threeBands(openMeteoLocation(NOW, { snowCm: waterAt2pm(water), tempC: () => tempC })));
  const { snowIn } = (await fetchForecasts([mountain('a', where)], NOW)).get('a')!;
  expect(snowIn.summit.gem[38]).toBeCloseTo(inches, 2);
  expect(snowIn.summit.gem[39]).toBe(0);
});

it('packs snow by what its own local day brings', async () => {
  const evening = MIDNIGHT + 48 * HOUR;
  respond(threeBands(openMeteoLocation(NOW, { snowCm: (t) => (t === evening || t === evening + HOUR ? STORM_CM : 0) })));
  const { snowIn } = (await fetchForecasts([mountain('a')], NOW)).get('a')!;
  expect(snowIn.summit.gfs.slice(47, 49)).toEqual([6.75, 6.75]);
});

it('makes snow lower down heavier', async () => {
  respond(threeBands(openMeteoLocation(NOW, { snowCm: waterAt2pm(0.5), tempC: () => -6 })));
  const { snowIn } = (await fetchForecasts([mountain('a')], NOW)).get('a')!;
  expect(snowIn.summit.ecmwf[38]).toBeCloseTo(6.16, 2);
  expect(snowIn.mid.ecmwf[38]).toBeCloseTo(5.41, 1);
  expect(snowIn.base.ecmwf[38]).toBeCloseTo(4.66, 1);
});

it("uses each model's own temperature", async () => {
  const tempC = { gfs: -10, ecmwf: 0, gem: 12 };
  respond(threeBands(openMeteoLocation(NOW, { snowCm: waterAt2pm(0.5), tempC: (_, model) => tempC[model] })));
  const { summit } = (await fetchForecasts([mountain('a')], NOW)).get('a')!.snowIn;
  expect([summit.gfs[38], summit.ecmwf[38], summit.gem[38]]).toEqual([6.75, 4.65, 2.5]);
});

it.each([
  ['winter', '2026-12-29T18:20:00Z', 264],
  ['late evening, when UTC is a day ahead', '2026-12-30T06:59:00Z', 264],
  ['spring DST', '2027-03-12T18:00:00Z', 263],
  ['autumn DST', '2027-11-05T18:00:00Z', 265],
])('stores yesterday and ten more local days: %s', async (_, iso, hours) => {
  respond(threeBands(openMeteoLocation(utc(iso), { snowCm: () => 2.54 })));
  const data = (await fetchForecasts([mountain('a')], utc(iso))).get('a')!;
  expect(data.snowIn.summit.gfs).toHaveLength(hours);
  expect(snowRange(data, 'summit', data.startHour, data.startHour + hours * HOUR).agreed).toBeGreaterThan(0);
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
  upstream.mockImplementation(async () => response());
  await expect(fetchForecasts([mountain('a')], NOW)).rejects.toThrow();
});

it('gives each mountain its own weather', async () => {
  const at = (temp: number) => openMeteoLocation(NOW, { tempC: () => temp });
  respond([...threeBands(at(0)), ...threeBands(at(10))]);
  const forecasts = await fetchForecasts([mountain('a'), mountain('b')], NOW);
  expect(['a', 'b'].map((id) => forecasts.get(id)!.summitTempF.gfs[0])).toEqual([32, 50]);
});
