import { describe, expect, it } from 'vitest';
import { headline, sortBySnow } from '../../src/web/lib/ranking.ts';
import { scaleMax, stakeTicks, timelineScale } from '../../src/web/lib/scale.ts';
import { mountain, mountainList, outlook, range, recent, summary } from './fixtures.ts';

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
  it('goes by the next five days, then days 6 to 10, then the name', () => {
    const wetter = at('Wetter later', [0, 0, 0, 0, 0, 30]);
    expect(names(sortBySnow([nextWeek, at('Dry', []), wetter, thursday, at('Arid', []), soon]))).toEqual([
      'Thursday',
      'Soon',
      'Wetter later',
      'Next week',
      'Arid',
      'Dry',
    ]);
  });

  it('puts later snow above a trace now, and no data last', () => {
    const missing = at('Missing', [], { outlook: null });
    expect(names(sortBySnow([missing, at('Trace', [0.8]), at('Dry', []), nextWeek]))).toEqual(['Next week', 'Dry', 'Trace', 'Missing']);
  });
});

describe('headline', () => {
  it('names the snowiest mountain of the next five days', () => {
    expect(headline(mountainList(now), now)).toEqual({ title: '22″ at Alta in the next 5 days', detail: null });
  });

  it('ignores an old forecast, even the biggest', () => {
    const old = at('Old', [30], { stale: true });
    expect(headline([old, soon], now).title).toBe('6″ at Soon in the next 5 days');
    expect(headline([old], now).title).toBe('No current forecasts');
  });

  it('points to later snow when the next five days are dry', () => {
    expect(headline([at('Dry', []), nextWeek], now)).toEqual({
      title: 'No mountain on this list shows an inch in the next 5 days',
      detail: 'Next week shows 20″ in days 6 to 10, but that is less certain.',
    });
    expect(headline([at('Dry', [])], now).detail).toBeNull();
  });
});

it('scales to the highest model with a floor, and ticks reach the top', () => {
  expect(scaleMax([range(null, null, null), range(1, 0, null)])).toBe(6);
  expect(scaleMax([range(10, 6, 14), range(3, 2, 28)])).toBe(28);
  expect(stakeTicks(6)).toEqual([0, 2, 4, 6]);
  expect(stakeTicks(14)).toEqual([0, 6, 12, 18]);
});

it('shares one scale between past and future bars', () => {
  const past = (last24h: number, daily: number[]) => at('Past', [9], { recent: recent(now, last24h, daily) });
  expect(timelineScale([past(0, [0, 36]), soon])(36)).toBe(100);
  expect(timelineScale([past(25, [0, 1])])(25)).toBe(100);
  expect(timelineScale([past(0, [])])(9)).toBe(100);
});
