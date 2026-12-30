import type { Band, DayForecast, DayGroup, GroupTotals } from '../../shared/types.ts';
import { dayName, inches } from './format.ts';

export const SPANS = [3, 5, 10] as const;
export type Span = (typeof SPANS)[number];

/** Ten days have no single total: the later half rests on fewer models. */
export const SPAN_GROUPS: Record<Span, DayGroup[]> = {
  3: ['days1to3'],
  5: ['days1to5'],
  10: ['days1to5', 'days6to10'],
};

export const GROUP_NAMES: Record<DayGroup, string> = {
  days1to3: 'Next 3 days',
  days1to5: 'Next 5 days',
  days6to10: 'Days 6–10, less certain',
};

export const HALVES = [
  { group: 'days1to5', from: 0, to: 5 },
  { group: 'days6to10', from: 5, to: 10 },
] as const;

const KEY = 'days-shown';

export function savedSpan(): Span {
  return SPANS.find((s) => String(s) === localStorage.getItem(KEY)) ?? 5;
}

export const saveSpan = (span: Span) => localStorage.setItem(KEY, String(span));

export const BAND_NAMES: Record<Band, string> = { base: 'base', mid: 'mid-mountain', summit: 'summit' };

export function whenText(days: DayForecast[], totals: GroupTotals, band: Band, today: string): string | null {
  const wet = days
    .slice(0, 5)
    .map((d) => ({ date: d.date, agreed: d.snow[band].agreed ?? 0 }))
    .filter((d) => d.agreed >= 1);
  if (wet.length === 0) {
    const later = totals.days6to10.agreed ?? 0;
    return later >= 1 ? `Days 6 to 10 show ${inches(later)}, but that is less certain.` : null;
  }
  const most = Math.max(...wet.map((d) => Math.round(d.agreed)));
  const top = wet.filter((d) => Math.round(d.agreed) === most);
  if (top.length > 2) return `Spread over ${wet.length} days, at most ${most}″ in one.`;
  const names = top.map((d) => (d.date === today ? 'today' : dayName(d.date, today, 'long')));
  return `Most in one day: ${most}″ ${names.join(' and ')}.`;
}
