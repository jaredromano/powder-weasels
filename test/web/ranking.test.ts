import { describe, expect, it } from 'vitest';
import { headline, sortBySnow } from '../../src/web/lib/ranking.ts';
import { scaleMax, stakeTicks } from '../../src/web/lib/scale.ts';
import { mountain, mountainList, range, summary, windows } from './fixtures.ts';

const now = Date.parse('2026-12-30T05:30:00Z');
type Next = ReturnType<typeof windows> | null;
const at = (name: string, next: Next, overrides = {}) =>
  summary(now, mountain(name.toLowerCase(), name, 'Utah'), { next, ...overrides });

describe('sortBySnow', () => {
  const trace = at('Trace', windows([0.8, 0.8, 0.8], [1, 1, 1], [1, 1, 1]));
  const later = at('Later', windows([0, 0, 0], [12, 12, 12], [14, 14, 14]));
  const missing = at('Missing', null);
  const dry = at('Dry', windows([0, 0, 0], [0, 0, 0], [0, 0, 0]));

  it('puts a storm in the next window above a trace now, and no data last', () => {
    expect(sortBySnow([missing, dry, trace, later], 24).map((s) => s.mountain.name)).toEqual([
      'Later',
      'Trace',
      'Dry',
      'Missing',
    ]);
  });
});

describe('headline', () => {
  it('names the snowiest mountain for the chosen window', () => {
    expect(headline(mountainList(now), 24, now).title).toBe('12″ at Alta in the next 24 hours');
    expect(headline(mountainList(now), 72, now).title).toBe('20″ at Alta in the next 72 hours');
  });

  it('ignores an old forecast, even the biggest', () => {
    const old = at('Old', windows([30, 30, 30], [30, 30, 30], [30, 30, 30]), { stale: true });
    const fresh = at('Fresh', windows([2, 2, 2], [2, 2, 2], [2, 2, 2]));
    expect(headline([old, fresh], 24, now).title).toBe('2″ at Fresh in the next 24 hours');
    expect(headline([old], 24, now).title).toBe('No current forecasts');
  });

  it('points to later snow when the window is dry', () => {
    const later = at('Later', windows([0, 0, 0], [3, 3, 3], [8, 8, 8]));
    expect(headline([later], 24, now)).toEqual({
      title: 'No mountain on this list shows an inch in the next 24 hours',
      detail: 'Later shows 8″ within 72 hours.',
    });
  });
});

it('scales to the highest model with a floor, and ticks reach the top', () => {
  expect(scaleMax([null, undefined, range(1, 0, null)])).toBe(6);
  expect(scaleMax([range(10, 6, 14), range(3, 2, 28)])).toBe(28);
  expect(stakeTicks(6)).toEqual([0, 2, 4, 6]);
  expect(stakeTicks(14)).toEqual([0, 6, 12, 18]);
});
