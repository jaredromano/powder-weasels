import { expect, it } from 'vitest';
import { rangeFrom, stationMissedSnow, sum } from '../../src/shared/snow-math.ts';

it('agrees on what at least two models reach', () => {
  expect(rangeFrom({ gfs: 1, ecmwf: 5, gem: 3 })).toMatchObject({ low: 1, agreed: 3, high: 5 });
  expect(rangeFrom({ gfs: 1, ecmwf: null, gem: 3 }).agreed).toBe(1);
  expect(rangeFrom({ gfs: 1, ecmwf: 5, gem: 3, nws: 4 })).toMatchObject({ low: 1, agreed: 4, high: 5 });
  expect(rangeFrom({ gfs: null, ecmwf: null, gem: 3 }).agreed).toBeNull();
});

it('gives no sum when a day is missing', () => {
  expect(sum([0.1, 0.2])).toBe(0.3);
  expect([sum([1, null]), sum([1, undefined])]).toEqual([null, null]);
});

it('distrusts a station only when it shows nothing and every model shows real snow', () => {
  const storm = rangeFrom({ gfs: 6, ecmwf: 12, gem: 9 });
  expect([stationMissedSnow(0, storm), stationMissedSnow(-3, storm), stationMissedSnow(1, storm)]).toEqual([true, true, false]);
  expect(stationMissedSnow(0, rangeFrom({ gfs: 5, ecmwf: 12, gem: 9 }))).toBe(false);
  expect(stationMissedSnow(0, null)).toBe(false);
});
