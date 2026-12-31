import { type SnowRange, STALE_AFTER_HOURS } from '../../shared/types.ts';

/** Snow amount for display. Traces show as "<1" so they don't read as zero or as an inch. */
export function inches(value: number): string {
  if (value < 0.05) return '0″';
  return value < 1 ? '<1″' : `${Math.round(value)}″`;
}

export function signedInches(value: number): string {
  const rounded = Math.round(value);
  if (rounded === 0) return 'No change';
  return `${rounded > 0 ? '+' : '−'}${Math.abs(rounded)}″`;
}

export const feet = (value: number) => `${Math.round(value).toLocaleString('en-US')} ft`;

function modelTotals(range: SnowRange): number[] {
  return Object.values(range.byModel).filter((v) => v !== null);
}

export interface RangeText {
  amount: string;
  spread: string;
  spoken: string;
}

/** Text for one period. Missing data is always worded, never shown as a number. */
export function rangeText(range: SnowRange | null): RangeText {
  const totals = range ? modelTotals(range) : [];
  if (!range || totals.length === 0) return { amount: '–', spread: 'No data', spoken: 'no data' };

  if (range.agreed === null) {
    const only = inches(totals[0]!);
    return { amount: '–', spread: `1 source: ${only}`, spoken: `only one source has data, ${only}` };
  }

  const amount = inches(range.agreed);
  const low = inches(range.low!);
  const high = inches(range.high!);
  const spread = `${low.replace('″', '')}–${high}`;
  if (totals.length === 2) {
    return low === high
      ? { amount, spread: '2 sources agree', spoken: `${amount}, both available sources agree` }
      : { amount, spread: `2 sources: ${spread}`, spoken: `${amount}, two sources range from ${low} to ${high}` };
  }
  if (low === high) return { amount, spread: 'All agree', spoken: `${amount}, all forecasts agree` };
  return { amount, spread, spoken: `${amount}, forecasts range from ${low} to ${high}` };
}

export function modelsSentence(range: SnowRange): string {
  const count = modelTotals(range).length;
  if (count === 0) return 'No forecast covers this whole period.';
  if (range.agreed === null) return 'Only one forecast covers this period, so there is nothing to check it against.';
  const who = ['', '', 'The two available forecasts', 'All three forecasts', 'All four forecasts'][count];
  const low = inches(range.low!);
  const high = inches(range.high!);
  return low === high ? `${who} agree.` : `${who} fall between ${low} and ${high}.`;
}

export function age(iso: string, now = Date.now()): string {
  const minutes = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.round(hours / 24)} days ago`;
}

export function hoursSince(iso: string, now = Date.now()): number {
  return (now - Date.parse(iso)) / 3_600_000;
}

/** Checks the age here too: an offline copy carries the `stale` flag from when it was saved. */
export function isStale(s: { stale: boolean; forecastAt: string | null }, now = Date.now()): boolean {
  return s.stale || s.forecastAt === null || hoursSince(s.forecastAt, now) > STALE_AFTER_HOURS;
}

/** Today's YYYY-MM-DD in a timezone. Swedish dates are already in that format. */
export function localDate(timezone: string, now = Date.now()): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: timezone }).format(now);
}

// A calendar date has no timezone, so it is formatted as UTC to keep it from shifting a day.
const weekday = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'UTC' });
const fullDate = new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' });

export function dayName(date: string, today: string, style: 'short' | 'dated' | 'long' = 'short'): string {
  if (style === 'long') return fullDate.format(Date.parse(date));
  if (date === today) return 'Today';
  const name = weekday.format(Date.parse(date));
  return style === 'short' ? name : `${name} ${Number(date.slice(8))}`;
}
