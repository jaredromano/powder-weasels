import type { SkiDay } from '../../shared/types.ts';
import { localDate } from './format.ts';

const DAYS_AHEAD = 14;

/** Today and the next 14 days on the member's calendar. */
export function skiDates(timezone: string, now = Date.now()): string[] {
  const today = Date.parse(localDate(timezone, now));
  return Array.from({ length: DAYS_AHEAD + 1 }, (_, i) => new Date(today + i * 86_400_000).toISOString().slice(0, 10));
}

const same = (a: SkiDay, b: SkiDay) => a.mountainId === b.mountainId && a.date === b.date;

/** Puts the day a write returned into the list. A day nobody is skiing any more disappears. */
export function replaceDay(days: SkiDay[], changed: SkiDay): SkiDay[] {
  const others = days.filter((day) => !same(day, changed));
  return changed.people.length > 0 ? [...others, changed] : others;
}

export function groupByDate(days: SkiDay[], mountainName: (id: string) => string): { date: string; days: SkiDay[] }[] {
  return [...new Set(days.map((day) => day.date))].sort().map((date) => ({
    date,
    days: days
      .filter((day) => day.date === date)
      .sort((a, b) => mountainName(a.mountainId).localeCompare(mountainName(b.mountainId))),
  }));
}

export const isIn = (day: SkiDay, memberId: string) => day.people.some((p) => p.id === memberId);

/** "You, Kelly and Max" */
export function peopleText(day: SkiDay, memberId: string): string {
  const others = day.people.filter((p) => p.id !== memberId).map((p) => p.displayName);
  return new Intl.ListFormat('en-US').format(isIn(day, memberId) ? ['You', ...others] : others);
}
