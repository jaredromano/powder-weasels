import type { SnowRange } from './types.ts';

export function rangeFrom(byModel: SnowRange['byModel']): SnowRange {
  const totals = Object.values(byModel).filter((v) => v !== null).sort((a, b) => b - a);
  return { byModel, low: totals.at(-1) ?? null, high: totals[0] ?? null, agreed: totals[1] ?? null };
}

/** Null if any day is missing, since a partial total reads as a dry spell. */
export function sum(values: (number | null | undefined)[]): number | null {
  let total = 0;
  for (const value of values) {
    if (value == null) return null;
    total += value;
  }
  return Math.round(total * 100) / 100;
}

// Wind or a faulty sensor can hide a whole storm.
const MISSED_SNOW_IN = 6;

export const stationMissedSnow = (gainIn: number, models: SnowRange | null) =>
  gainIn < 1 && models !== null && models.agreed !== null && models.low! >= MISSED_SNOW_IN;
