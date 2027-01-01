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

const respond = (...body: unknown[]) => upstream.mockImplementation(async () => Response.json(body));

it('asks for every summit in one request, for hours covering every local day', async () => {
  respond(openMeteoLocation(NOW), openMeteoLocation(NOW));
  const east = mountain('b', { lat: 39, timezone: 'America/New_York', elevationFt: { base: 1000, mid: 2000, summit: 3000 } });
  await fetchForecasts([mountain('a'), east], NOW);
  expect(upstream).toHaveBeenCalledTimes(1);
  const params = new URL(String(upstream.mock.calls[0]![0])).searchParams;
  expect(params.get('latitude')).toBe('40.5,39');
  expect(params.get('elevation')).toBe('3353,914');
  expect(params.get('start_hour')).toBe('2026-12-28T05:00');
  expect(params.get('end_hour')).toBe('2027-01-08T07:00');
});

it.each([
  [3000, ''],
  [7000, ',wind_speed_850hPa,wind_speed_700hPa'],
  [12000, ',wind_speed_700hPa,wind_speed_600hPa'],
  [14500, ',wind_speed_700hPa,wind_speed_600hPa'],
])('asks for the wind around a summit at %i ft', async (summit, levels) => {
  respond(openMeteoLocation(NOW));
  await fetchForecasts([mountain('a', { elevationFt: { base: 1000, mid: 2000, summit } })], NOW);
  expect(new URL(String(upstream.mock.calls[0]![0])).searchParams.get('hourly')).toBe(
    `snowfall,temperature_2m,wind_gusts_10m,freezing_level_height${levels}`,
  );
});

it('takes gusts from the height of the summit, or from the ground where those are stronger', async () => {
  const location = openMeteoLocation(NOW, { windKmh: (_, model) => (model === 'gem' ? 160.9344 : 16.09344) });
  const fill = (key: string, kmh: number | null) => (location.hourly[key] = location.hourly.time!.map(() => kmh));
  fill('wind_speed_700hPa_gfs_seamless', 64.37376);
  fill('wind_speed_600hPa_gfs_seamless', 96.56064);
  fill('wind_speed_600hPa_ecmwf_ifs025', null);
  respond(location);
  const halfway = mountain('a', { elevationFt: { base: 8000, mid: 9500, summit: 11840 } });
  const { summitWindMph } = (await fetchForecasts([halfway], NOW)).get('a')!;
  expect([summitWindMph.gfs[0], summitWindMph.ecmwf[0], summitWindMph.gem[0]]).toEqual([50, 10, 100]);
});

it('moves snowfall to the hour it fell in and leaves instant readings on their stamp', async () => {
  const at = MIDNIGHT + 10 * HOUR;
  respond(
    openMeteoLocation(NOW, {
      snowCm: (t) => (t === at ? STORM_CM : 0),
      tempC: (t) => (t === at ? 0 : -10),
      windKmh: (t) => (t === at ? 16.09344 : 0),
    }),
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
  respond(openMeteoLocation(NOW, { snowCm: waterAt2pm(water), tempC: () => tempC }));
  const { snowIn } = (await fetchForecasts([mountain('a', where)], NOW)).get('a')!;
  expect(snowIn.summit.gem[38]).toBeCloseTo(inches, 2);
  expect(snowIn.summit.gem[39]).toBe(0);
});

it('packs snow by what its own local day brings', async () => {
  const evening = MIDNIGHT + 48 * HOUR;
  respond(openMeteoLocation(NOW, { snowCm: (t) => (t === evening || t === evening + HOUR ? STORM_CM : 0) }));
  const { snowIn } = (await fetchForecasts([mountain('a')], NOW)).get('a')!;
  expect(snowIn.summit.gfs.slice(47, 49)).toEqual([6.75, 6.75]);
});

it('makes snow lower down heavier, and turns it to rain between 32 and 35.6°F', async () => {
  const at = async (tempC: number) => {
    respond(openMeteoLocation(NOW, { snowCm: waterAt2pm(0.5), tempC: () => tempC }));
    const { snowIn } = (await fetchForecasts([mountain('a')], NOW)).get('a')!;
    return [snowIn.summit, snowIn.mid, snowIn.base].map((band) => band.ecmwf[38]!);
  };
  const cold = await at(-6);
  [6.16, 5.41, 4.66].forEach((inches, i) => expect(cold[i]).toBeCloseTo(inches, 1));
  const [summit, mid, base] = await at(-2);
  expect(summit).toBeGreaterThan(mid!);
  expect(mid).toBeGreaterThan(1);
  expect(base).toBe(0);
});

it("uses each model's own temperature", async () => {
  const tempC = { gfs: -10, ecmwf: 0, gem: 12 };
  respond(openMeteoLocation(NOW, { snowCm: waterAt2pm(0.5), tempC: (_, model) => tempC[model] }));
  const { summit } = (await fetchForecasts([mountain('a')], NOW)).get('a')!.snowIn;
  expect([summit.gfs[38], summit.ecmwf[38], summit.gem[38]]).toEqual([6.75, 4.65, 2.5]);
});

it.each([
  ['winter', '2026-12-29T18:20:00Z', 264],
  ['late evening, when UTC is a day ahead', '2026-12-30T06:59:00Z', 264],
  ['spring DST', '2027-03-12T18:00:00Z', 263],
  ['autumn DST', '2027-11-05T18:00:00Z', 265],
])('stores yesterday and ten more local days: %s', async (_, iso, hours) => {
  respond(openMeteoLocation(utc(iso), { snowCm: () => 2.54 }));
  const data = (await fetchForecasts([mountain('a')], utc(iso))).get('a')!;
  expect(data.snowIn.summit.gfs).toHaveLength(hours);
  expect(snowRange(data, 'summit', data.startHour, data.startHour + hours * HOUR).agreed).toBeGreaterThan(0);
});

it('turns missing hours and missing models into nulls', async () => {
  const location = openMeteoLocation(NOW);
  const gap = location.hourly.time!.indexOf(MIDNIGHT + 5 * HOUR);
  for (const values of Object.values(location.hourly)) values.splice(gap, 1);
  delete location.hourly.snowfall_gem_seamless;
  respond(location);
  const data = (await fetchForecasts([mountain('a')], NOW)).get('a')!;
  expect(data.snowIn.base.gfs.slice(3, 6)).toEqual([0, null, 0]);
  expect(data.snowIn.base.gem.every((v) => v === null)).toBe(true);
});

it('reads a recorded response', async () => {
  respond(fixture);
  const data = (await fetchForecasts([mountain('a')], fixture.hourly.time[1]!)).get('a')!;
  const i = (fixture.hourly.time[0]! - data.startHour) / HOUR;
  const expected = fixture.hourly.temperature_2m_gem_seamless.map((c) => Math.round((c * 1.8 + 32) * 10) / 10);
  expect(data.summitTempF.gem.slice(i - 1, i + 5)).toEqual([null, ...expected, null]);
  expect(data.snowIn.summit.gfs[i + 2]).toBeGreaterThan(0);
  expect(data.summitWindMph.ecmwf[i]).toBeGreaterThan(5);
});

it('drops one unusable mountain and keeps the others', async () => {
  const good = openMeteoLocation(NOW);
  const empty = openMeteoLocation(NOW, { snowCm: () => null });
  respond(empty, good, null);
  const result = await fetchForecasts([mountain('empty'), mountain('good'), mountain('null')], NOW);
  expect([...result.keys()]).toEqual(['good']);
});

it.each([
  ['a single object where several were asked for', () => Response.json(openMeteoLocation(NOW))],
  ['a long list', () => Response.json([1, 2, 3].map(() => openMeteoLocation(NOW)))],
  ['JSON cut off', () => new Response('[{"hourly":')],
  ['an HTML page', () => new Response('<html>')],
  ['a 429', () => Response.json({ error: true, reason: 'limit' }, { status: 429 })],
])('rejects %s', async (_, response) => {
  upstream.mockImplementation(async () => response());
  await expect(fetchForecasts([mountain('a'), mountain('b')], NOW)).rejects.toThrow();
});

it('gives each mountain its own weather', async () => {
  const at = (temp: number) => openMeteoLocation(NOW, { tempC: () => temp });
  respond(at(0), at(10));
  const forecasts = await fetchForecasts([mountain('a'), mountain('b')], NOW);
  expect(['a', 'b'].map((id) => forecasts.get(id)!.summitTempF.gfs[0])).toEqual([32, 50]);
});
