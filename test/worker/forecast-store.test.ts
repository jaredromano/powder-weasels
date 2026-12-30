import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import { loadForecasts, nextWindow, snowRange } from '../../src/worker/lib/forecast-store.ts';
import { localDays } from '../../src/worker/lib/local-days.ts';
import { storedForecast, utc } from './forecast-helpers.ts';

const START = utc('2026-12-29T07:00:00Z');
const HOUR = 3600;

it('agrees on the amount at least two models reach', () => {
  const range = snowRange(storedForecast(START, 24, { gfs: 0.5, ecmwf: 0.1, gem: 0.25 }), 'summit', START, START + 10 * HOUR);
  expect(range).toEqual({ byModel: { gfs: 5, ecmwf: 1, gem: 2.5 }, low: 1, high: 5, agreed: 2.5 });
});

it('uses the lower of two models, and has no agreed amount with one or none', () => {
  const range = (snow: Parameters<typeof storedForecast>[2]) =>
    snowRange(storedForecast(START, 24, snow), 'base', START, START + 10 * HOUR);
  expect(range({ gfs: 0.5, ecmwf: null, gem: 0.2 })).toMatchObject({ low: 2, high: 5, agreed: 2 });
  expect(range({ gfs: null, ecmwf: null, gem: 0.2 })).toMatchObject({ low: 2, high: 2, agreed: null });
  expect(range({ gfs: null, ecmwf: null, gem: null })).toMatchObject({ low: null, high: null, agreed: null });
});

it('is null for a model with any missing hour in the period, and only then', () => {
  const data = storedForecast(START, 24, { gfs: 1, ecmwf: 1, gem: 1 });
  data.snowIn.mid.gfs[5] = null;
  expect(snowRange(data, 'mid', START, START + 6 * HOUR).byModel).toEqual({ gfs: null, ecmwf: 6, gem: 6 });
  expect(snowRange(data, 'mid', START, START + 5 * HOUR).byModel.gfs).toBe(5);
  expect(snowRange(data, 'mid', START + 6 * HOUR, START + 7 * HOUR).byModel.gfs).toBe(1);
});

it('is null when the period reaches past either end of the data', () => {
  const data = storedForecast(START, 24, { gfs: 1, ecmwf: 1, gem: 1 });
  expect(nextWindow(data, 'summit', START, 24).agreed).toBe(24);
  expect(nextWindow(data, 'summit', START + 60, 24).agreed).toBeNull();
  expect(snowRange(data, 'summit', START - 60, START + HOUR).agreed).toBeNull();
});

it('prorates partial hours', () => {
  const data = storedForecast(START, 48, { gfs: 0, ecmwf: 0, gem: 0 });
  data.snowIn.summit.gfs[0] = 1;
  data.snowIn.summit.gfs[24] = 4;
  // A quarter of hour 0 is left, and three quarters of hour 24 are inside the window.
  expect(nextWindow(data, 'summit', START + 45 * 60, 24).byModel.gfs).toBe(0.25 + 3);
});

it('loads only the requested mountains that have data', async () => {
  const insert = env.DB.prepare('INSERT INTO forecasts (mountain_id, fetched_at, last_attempt_at, data_json) VALUES (?, ?, 0, ?)');
  const data = storedForecast(START, 2);
  await env.DB.batch([
    insert.bind('a', 100, JSON.stringify(data)),
    insert.bind('b', 100, JSON.stringify(data)),
    insert.bind('c', null, null),
  ]);
  expect(await loadForecasts(env, ['a', 'c', 'missing'])).toEqual([{ mountainId: 'a', fetchedAt: 100, data }]);
  expect(await loadForecasts(env, [])).toEqual([]);
});

it('finds local days across DST changes', () => {
  const spring = localDays('America/Denver', utc('2027-03-14T18:00:00Z'), 2);
  expect(spring).toEqual([
    { date: '2027-03-14', start: utc('2027-03-14T07:00:00Z'), end: utc('2027-03-15T06:00:00Z') },
    { date: '2027-03-15', start: utc('2027-03-15T06:00:00Z'), end: utc('2027-03-16T06:00:00Z') },
  ]);
  const [autumn] = localDays('America/Los_Angeles', utc('2027-11-07T12:00:00Z'), 1);
  expect(autumn!.end - autumn!.start).toBe(25 * HOUR);
  // Just before local midnight, when UTC is already on the next date.
  expect(localDays('America/Denver', utc('2026-12-30T06:59:59Z'), 1)[0]!.date).toBe('2026-12-29');
  expect(localDays('Asia/Tokyo', utc('2026-12-29T15:00:00Z'), 1)[0]).toMatchObject({
    date: '2026-12-30',
    start: utc('2026-12-29T15:00:00Z'),
  });
});
