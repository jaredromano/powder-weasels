import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { nextWindow, snowRange } from '../../src/worker/lib/forecast-store.ts';
import { addNwsSnow, fetchNwsSnow, keepNwsSnow, type NwsSnow } from '../../src/worker/lib/nws.ts';
import { mountain, storedForecast, utc } from './forecast-helpers.ts';

const HOUR = 3600;
const START = utc('2026-12-30T07:00:00Z'); // Yesterday's midnight in Denver
const NOW = START + 40 * HOUR;
const GRID = 'https://api.weather.gov/gridpoints/BOU/43,75';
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

const period = (hoursFromStart: number, length: string, value: number | null) => ({
  validTime: `${new Date((START + hoursFromStart * HOUR) * 1000).toISOString().slice(0, 19)}+00:00/${length}`,
  value,
});

function respond(values: object[], { uom = 'wmoUnit:mm', elevation = 3000, gridUrl = GRID } = {}) {
  const grid = {
    geometry: { type: 'Polygon', coordinates: [[[1, 2]]] },
    properties: {
      elevation: { unitCode: 'wmoUnit:m', value: elevation },
      temperature: { uom: 'wmoUnit:degC', values: [period(30, 'PT1H', 3)] },
      snowfallAmount: { uom, values },
      snowLevel: { values: [] },
    },
  };
  upstream.mockImplementation(async (url) =>
    new Response(JSON.stringify(String(url).includes('/points/') ? { properties: { forecastGridData: gridUrl } } : grid, null, 4)),
  );
}

it('reads inches, elevation and every length of period', async () => {
  respond([period(30, 'PT6H', 25.4), period(36, 'P1D', 0), period(60, 'P1DT6H', 50.8), period(90, 'PT6H', null)]);
  const snow = (await fetchNwsSnow(mountain('a')))!;
  expect(snow.elevationFt).toBeCloseTo(9843, 0);
  expect(snow.periods.map((p) => [(p.start - START) / HOUR, p.hours, p.snowIn])).toEqual([[30, 6, 1], [36, 24, 0], [60, 30, 2]]);
  expect(upstream.mock.calls.map(([url]) => String(url))).toEqual(['https://api.weather.gov/points/40.5,-111.6', GRID]);
});

it('does not ask about Canada', async () => {
  expect(await fetchNwsSnow(mountain('a', { region: 'Alberta' }))).toBeNull();
  expect(upstream).not.toHaveBeenCalled();
});

it('tries again after one failure and gives up after two', async () => {
  respond([period(30, 'PT6H', 25.4)]);
  upstream.mockImplementationOnce(async () => new Response('busy', { status: 503 }));
  expect((await fetchNwsSnow(mountain('a')))!.periods).toHaveLength(1);
  upstream.mockReset();
  upstream.mockImplementation(async () => new Response('busy', { status: 503 }));
  await expect(fetchNwsSnow(mountain('a'))).rejects.toThrow('NWS 503');
  expect(upstream).toHaveBeenCalledTimes(2);
});

it.each([
  ['other units', { uom: 'wmoUnit:m' }, [period(30, 'PT6H', 1)]],
  ['another host', { gridUrl: 'https://example.test/grid' }, [period(30, 'PT6H', 1)]],
  ['an unreadable period', {}, [{ validTime: 'soon', value: 1 }]],
])('rejects %s', async (_, options, values) => {
  respond(values, options);
  await expect(fetchNwsSnow(mountain('a'))).rejects.toThrow();
});

/** 0.25 inches an hour from 6 hours before NOW until `hoursAhead` after it. */
const nwsSnow = (hoursAhead: number, elevationFt = 10_000): NwsSnow => ({
  elevationFt,
  periods: [{ start: NOW - 6 * HOUR, hours: 6 + hoursAhead, snowIn: (6 + hoursAhead) / 4 }],
});

it('counts as a source when it reaches far enough ahead', () => {
  const forecast = storedForecast(START, 264, { gfs: 0.5, ecmwf: 0.125, gem: 0 });
  addNwsSnow(forecast, mountain('a'), nwsSnow(131), NOW);
  expect(forecast.snowIn.summit).not.toHaveProperty('nws');
  addNwsSnow(forecast, mountain('a'), nwsSnow(132), NOW);
  expect(nextWindow(forecast, 'summit', NOW, 48)).toEqual({ byModel: { gfs: 24, ecmwf: 6, gem: 0, nws: 12 }, low: 0, high: 24, agreed: 12 });
  expect(snowRange(forecast, 'summit', NOW, NOW + 133 * HOUR).byModel).not.toHaveProperty('nws');
});

it('leaves out elevations far below its forecast point', () => {
  const forecast = storedForecast(START, 264);
  addNwsSnow(forecast, mountain('a'), nwsSnow(140, 11_000), NOW);
  expect([forecast.snowIn.base.nws, forecast.snowIn.mid.nws?.at(-1), forecast.snowIn.summit.nws?.at(-1)]).toEqual([undefined, 0.25, 0.25]);
});

it('lines hours up with the stored forecast and drops those outside it', () => {
  const forecast = storedForecast(START, 180);
  const at = (hour: number, hours: number) => ({ start: START + hour * HOUR, hours, snowIn: hours });
  addNwsSnow(forecast, mountain('a'), { elevationFt: 9000, periods: [at(-3, 6), at(177, 6)] }, NOW);
  const nws = forecast.snowIn.summit.nws!;
  expect(nws).toHaveLength(180);
  expect([nws.slice(0, 4), nws.slice(176)]).toEqual([[1, 1, 1, null], [null, 1, 1, 1]]);
});

it('keeps the previous forecast at the right hours while it reaches far enough', () => {
  const previous = storedForecast(START, 264);
  addNwsSnow(previous, mountain('a'), { elevationFt: 11_000, periods: [{ start: NOW, hours: 160, snowIn: 0 }, { start: NOW + 160 * HOUR, hours: 1, snowIn: 5 }] }, NOW);
  const next = storedForecast(START + 24 * HOUR, 264);
  keepNwsSnow(next, previous, NOW + 24 * HOUR);
  expect(next.snowIn.base).not.toHaveProperty('nws');
  expect(snowRange(next, 'summit', NOW + 160 * HOUR, NOW + 161 * HOUR).byModel.nws).toBe(5);

  const later = storedForecast(START + 48 * HOUR, 264);
  keepNwsSnow(later, previous, NOW + 48 * HOUR);
  expect(later.snowIn.summit).not.toHaveProperty('nws');
});
