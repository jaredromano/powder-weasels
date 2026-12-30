import { describe, expect, it } from 'vitest';
import { headline, sortBySnow } from '../../src/web/lib/ranking.ts';
import { scaleMax, stakeTicks } from '../../src/web/lib/scale.ts';
import { mountain, mountainList, outlook, range, summary } from './fixtures.ts';

const now = Date.parse('2026-12-30T05:30:00Z');
const at = (name: string, inches: number[], overrides = {}) =>
  summary(now, mountain(name.toLowerCase(), name, 'Utah'), {
    outlook: outlook(now, inches.map((v) => [v, v, v])),
    ...overrides,
  });
const names = (list: ReturnType<typeof sortBySnow>) => list.map((s) => s.mountain.name);

const soon = at('Soon', [6]);
const thursday = at('Thursday', [0, 0, 0, 9]);
const nextWeek = at('Next week', [0, 0, 0, 0, 0, 20]);

describe('sortBySnow', () => {
  it('follows the number of days', () => {
    const list = [nextWeek, thursday, soon];
    expect(names(sortBySnow(list, 3))).toEqual(['Soon', 'Thursday', 'Next week']);
    expect(names(sortBySnow(list, 5))).toEqual(['Thursday', 'Soon', 'Next week']);
    expect(names(sortBySnow(list, 10))).toEqual(['Next week', 'Thursday', 'Soon']);
  });

  it('puts later snow above a trace now, and no data last', () => {
    const missing = at('Missing', [], { outlook: null });
    expect(names(sortBySnow([missing, at('Dry', []), at('Trace', [0.8]), thursday], 3))).toEqual([
      'Thursday',
      'Dry',
      'Trace',
      'Missing',
    ]);
  });

  it('still counts the first five days when the later ones are missing', () => {
    const cutOff = at('Cut off', [], {
      outlook: outlook(now, [[8, 8, 8], ...Array(4).fill([0, 0, 0]), [null, null, null]]),
    });
    expect(names(sortBySnow([soon, cutOff], 10))).toEqual(['Cut off', 'Soon']);
  });
});

describe('headline', () => {
  it('names the snowiest mountain for the chosen days', () => {
    expect(headline(mountainList(now), 3, now).title).toBe('22″ at Alta in the next 3 days');
    expect(headline(mountainList(now), 5, now).title).toBe('22″ at Alta in the next 5 days');
    expect(headline(mountainList(now), 10, now)).toEqual({
      title: 'Most snow in 10 days: Alta',
      detail: '22″ in the next 5 days, then 8″ in days 6 to 10, which is less certain.',
    });
  });

  it('ignores an old forecast, even the biggest', () => {
    const old = at('Old', [30], { stale: true });
    expect(headline([old, soon], 5, now).title).toBe('6″ at Soon in the next 5 days');
    expect(headline([old], 5, now).title).toBe('No current forecasts');
  });

  it('points to later snow when the chosen days are dry', () => {
    expect(headline([thursday], 3, now)).toEqual({
      title: 'No mountain on this list shows an inch in the next 3 days',
      detail: 'Thursday shows 9″ within 5 days.',
    });
    expect(headline([nextWeek], 5, now).detail).toBe('Next week shows 20″ in days 6 to 10, but that is less certain.');
    expect(headline([at('Dry', [])], 10, now)).toEqual({
      title: 'No mountain on this list shows an inch in the next 10 days',
      detail: null,
    });
  });
});

it('scales to the highest model with a floor, and ticks reach the top', () => {
  expect(scaleMax([range(null, null, null), range(1, 0, null)])).toBe(6);
  expect(scaleMax([range(10, 6, 14), range(3, 2, 28)])).toBe(28);
  expect(stakeTicks(6)).toEqual([0, 2, 4, 6]);
  expect(stakeTicks(14)).toEqual([0, 6, 12, 18]);
});
