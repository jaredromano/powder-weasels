import type { SnowRange } from '../../shared/types.ts';

/** Top of a shared scale. The 6-inch floor keeps a dusting from filling the panel. */
export function scaleMax(ranges: (SnowRange | null | undefined)[]): number {
  return Math.max(6, ...ranges.map((r) => r?.high ?? 0));
}

/** Round tick values from 0 up to at least `max`. */
export function stakeTicks(max: number): number[] {
  const step = [2, 3, 6, 12].find((s) => max / s <= 4) ?? 24;
  return Array.from({ length: Math.ceil(max / step) + 1 }, (_, i) => i * step);
}
