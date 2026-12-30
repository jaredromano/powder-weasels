import type { MountainSummary, SnowRange } from '../../shared/types.ts';

/** Top of a shared scale. The 6-inch floor keeps a dusting from filling the panel. */
export function scaleMax(ranges: SnowRange[]): number {
  return Math.max(6, ...ranges.map((r) => r.high ?? 0));
}

export type BarHeight = (value: number) => number;

export const linearHeight = (max: number): BarHeight => (value) => (value / max) * 100;

/** Keeps small amounts visible next to a big storm. Only for bars without tick marks. */
export const squareRootHeight = (max: number): BarHeight => (value) => Math.sqrt(value / max) * 100;

/** One scale for past and future bars of every mountain, so they compare. */
export function timelineScale(list: MountainSummary[]): BarHeight {
  const past = list.flatMap(({ recent: { last24h, groups } }) => [
    last24h?.amountIn ?? 0,
    ...[...groups.days1to5.days, ...groups.days6to10.days].map((d) => d.amountIn ?? 0),
  ]);
  return squareRootHeight(Math.max(scaleMax(list.flatMap((s) => s.outlook?.days.map((d) => d.snow) ?? [])), ...past));
}

/** Round tick values from 0 up to at least `max`. */
export function stakeTicks(max: number): number[] {
  const step = [2, 3, 6, 12].find((s) => max / s <= 4) ?? 24;
  return Array.from({ length: Math.ceil(max / step) + 1 }, (_, i) => i * step);
}
