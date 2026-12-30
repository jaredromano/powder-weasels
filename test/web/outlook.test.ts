import { expect, it } from 'vitest';
import type { DayForecast } from '../../src/shared/types.ts';
import { whenText } from '../../src/web/lib/outlook.ts';
import { localDay, outlook } from './fixtures.ts';

const now = Date.parse('2026-12-30T05:30:00Z');

function when(inches: number[]) {
  const { days, totals } = outlook(now, inches.map((v) => [v, v, v]));
  const byBand = days.map(({ date, snow }) => ({ date, snow: { summit: snow, mid: snow, base: snow } }));
  return whenText(byBand as DayForecast[], totals, 'summit', localDay(now, 0));
}

it('names the snowiest days', () => {
  expect(when([2, 9, 4])).toBe('Most in one day: 9″ Wednesday, Dec 30.');
  expect(when([9, 1])).toBe('Most in one day: 9″ today.');
  expect(when([0, 5, 5.2])).toBe('Most in one day: 5″ Wednesday, Dec 30 and Thursday, Dec 31.');
  expect(when([2, 5, 5, 5])).toBe('Spread over 4 days, at most 5″ in one.');
});

it('points to days 6-10 only when the first five are dry', () => {
  expect(when([0.5, 0, 0, 0, 0, 0, 7])).toBe('Days 6 to 10 show 7″, but that is less certain.');
  expect(when([0.5])).toBeNull();
});
