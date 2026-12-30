import type { DayGroup, MountainSummary } from '../../shared/types.ts';
import { inches, isStale } from './format.ts';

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

/** Names the snowiest mountain. Old forecasts are left out. */
export function headline(list: MountainSummary[], now = Date.now()) {
  const current = list.filter((s) => !isStale(s, now) && total(s, 'days1to5') !== null);
  if (current.length === 0) return { title: 'No current forecasts', detail: 'Amounts below are old or missing.' };

  const top = sortBySnow(current)[0]!;
  const near = total(top, 'days1to5')!;
  if (near >= 1) return { title: `${inches(near)} at ${top.mountain.name} in the next 5 days`, detail: null };
  // All are under an inch, so the order now follows days 6 to 10.
  const far = total(top, 'days6to10') ?? 0;
  return {
    title: 'No mountain on this list shows an inch in the next 5 days',
    detail: far >= 1 ? `${top.mountain.name} shows ${inches(far)} in days 6 to 10, but that is less certain.` : null,
  };
}
