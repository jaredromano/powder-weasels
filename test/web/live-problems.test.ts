import { expect, it } from 'vitest';
// @ts-expect-error a plain script, so GitHub can run it without installing anything
import { liveProblems } from '../../scripts/live-problems.mjs';

const NOW = Date.parse('2027-01-01T12:00:00Z');
const hoursAgo = (hours: number) => new Date(NOW - hours * 3_600_000).toISOString();

const row = (i: number) => ({
  mountain: { snotel: i % 2 ? { triplet: '1:UT:SNTL' } : null },
  forecastAt: hoursAgo(2),
  conditions: { observedAt: hoursAgo(1) },
  outlook: { totals: { days1to5: { byModel: { gfs: 1, ecmwf: 0, gem: 2, ...(i % 3 && { nws: 0 }) } } } },
  recent: { groups: { days1to5: { totalIn: 0 } } },
});
type Row = ReturnType<typeof row>;

const problems = (count: number, change: (r: Row) => unknown): string[] => {
  const rows = Array.from({ length: 30 }, (_, i) => row(i));
  rows.slice(0, count).forEach(change);
  return liveProblems(rows, NOW).flatMap((r: { text: string; bad: boolean }) => (r.bad ? [r.text] : []));
};

it('finds nothing wrong with a healthy list, or with a few failures', () => {
  expect(problems(0, () => {})).toEqual([]);
  expect(problems(3, (r) => Object.assign(r, { forecastAt: null, conditions: null, outlook: null }))).toEqual([]);
});

it.each<[string, (r: Row) => unknown]>([
  ['more than 8 hours old', (r) => (r.forecastAt = hoursAgo(9))],
  ['no reading in 36 hours', (r) => (r.conditions.observedAt = hoursAgo(40))],
  ['no ECMWF forecast', (r) => Object.assign(r.outlook.totals.days1to5.byModel, { ecmwf: null })],
  ['no Weather Service forecast', (r) => delete r.outlook.totals.days1to5.byModel.nws],
  ['no past snow', (r) => Object.assign(r.recent.groups.days1to5, { totalIn: null })],
])('notices %s', (text, change) => {
  expect(problems(30, change)).toEqual([expect.stringContaining(text)]);
});

it('fails on an empty list', () => {
  expect(liveProblems([], NOW).every((r: { bad: boolean }) => r.bad)).toBe(true);
});
