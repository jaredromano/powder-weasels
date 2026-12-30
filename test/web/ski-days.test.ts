import { expect, it } from 'vitest';
import type { SkiDay } from '../../src/shared/types.ts';
import { groupByDate, peopleText, replaceDay, skiDates } from '../../src/web/lib/ski-days.ts';

const sam = { id: 'm1', displayName: 'Sam' };
const kelly = { id: 'm2', displayName: 'Kelly' };
const day = (mountainId: string, date: string, people = [sam]): SkiDay => ({ mountainId, date, people });

it("offers today to 14 days ahead on the member's calendar", () => {
  const newYearInUtc = Date.parse('2027-01-01T05:00:00Z');
  const dates = skiDates('America/Denver', newYearInUtc);
  expect(dates).toHaveLength(15);
  expect([dates[0], dates[1], dates[14]]).toEqual(['2026-12-31', '2027-01-01', '2027-01-14']);
  expect(skiDates('UTC', newYearInUtc)[0]).toBe('2027-01-01');
});

it('counts calendar days across a clock change', () => {
  expect(new Set(skiDates('America/Denver', Date.parse('2027-03-08T06:30:00Z'))).size).toBe(15);
});

it('replaces one day and drops it once it is empty', () => {
  const days = [day('alta', '2027-01-02'), day('alta', '2027-01-03')];
  const joined = replaceDay(days, day('alta', '2027-01-02', [kelly, sam]));
  expect(joined).toHaveLength(2);
  expect(joined).toContainEqual(day('alta', '2027-01-02', [kelly, sam]));
  expect(replaceDay(days, day('alta', '2027-01-02', []))).toEqual([day('alta', '2027-01-03')]);
});

it('groups by date, then mountain name', () => {
  const groups = groupByDate([day('b', '2027-01-03'), day('b', '2027-01-02'), day('a', '2027-01-03')], (id) => id);
  expect(groups.map((g) => [g.date, g.days.map((d) => d.mountainId)])).toEqual([
    ['2027-01-02', ['b']],
    ['2027-01-03', ['a', 'b']],
  ]);
});

it('puts you first', () => {
  const both = day('alta', '2027-01-02', [kelly, sam]);
  expect(peopleText(both, 'm1')).toBe('You and Kelly');
  expect(peopleText(both, 'someone-else')).toBe('Kelly and Sam');
});
