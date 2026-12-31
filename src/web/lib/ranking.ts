import type { DayGroup, MountainSummary } from '../../shared/types.ts';

const total = (s: MountainSummary, group: DayGroup) => s.outlook?.totals[group].agreed ?? null;

/** Under an inch counts as nothing, so a trace now doesn't outrank a foot later. No data sorts last. */
function snowKey(s: MountainSummary, group: DayGroup): number {
  const amount = total(s, group);
  if (amount === null) return -1;
  return amount < 1 ? 0 : amount;
}

/** By the next five days, then days 6 to 10, then the name. */
export function sortBySnow(list: MountainSummary[]): MountainSummary[] {
  return [...list].sort(
    (a, b) =>
      snowKey(b, 'days1to5') - snowKey(a, 'days1to5') ||
      snowKey(b, 'days6to10') - snowKey(a, 'days6to10') ||
      a.mountain.name.localeCompare(b.mountain.name),
  );
}
