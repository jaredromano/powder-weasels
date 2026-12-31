import type { Band, DayForecast, DayGroup, GroupTotals } from '../../shared/types.ts';
import { dayName, inches } from './format.ts';

export const GROUP_NAMES: Record<DayGroup, string> = {
  days1to5: 'Next 5 days',
  days6to10: 'Days 6–10, less certain',
};

export const PAST_NAMES: Record<DayGroup, string> = { days1to5: 'Previous 5 days', days6to10: 'Previous 6–10 days' };

export const HALVES = [
  { group: 'days1to5', from: 0, to: 5 },
  { group: 'days6to10', from: 5, to: 10 },
] as const;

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
