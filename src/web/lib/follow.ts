import type { Follow, SnowRange } from '../../shared/types.ts';
import { inches } from './format.ts';

export const BAND_PLACE = { summit: 'at the summit', mid: 'mid-mountain', base: 'at the base' } as const;

export const followText = (f: Follow) =>
  `Alerts you at ${inches(f.thresholdIn)} or more in ${f.windowHours} hours ${BAND_PLACE[f.band]}.`;

export function parseThreshold(text: string): number | null {
  const value = /^\d+$/.test(text.trim()) ? Number(text) : 0;
  return value >= 1 && value <= 48 ? value : null;
}

export function stepThreshold(text: string, by: number, fallback: number): number {
  const typed = Number.parseFloat(text);
  const next = Math.round((Number.isNaN(typed) ? fallback : typed) + by);
  return Math.min(48, Math.max(1, next));
}

/** What the current forecast means for an alert at this amount. Empty without a usable forecast. */
export function alertOutlook(range: SnowRange | undefined, thresholdIn: number): string {
  if (range?.agreed == null) return '';
  // Compares the exact amount, as the alert does, so 5.8 shown as 6 doesn't promise an alert at 6.
  const enough = range.agreed >= thresholdIn;
  const amount = inches(range.agreed);
  if (!enough && Math.round(range.agreed) >= thresholdIn) return `The forecast is now just under ${amount}, not quite enough.`;
  return `The forecast is now ${amount}, ${enough ? 'enough' : 'not enough'} for an alert.`;
}
