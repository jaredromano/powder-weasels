import { type MountainSummary, type WindowHours, WINDOWS } from '../../shared/types.ts';
import { inches, isStale } from './format.ts';

/** Under an inch counts as nothing, so a trace now doesn't outrank a foot tomorrow. No data sorts last. */
function snowKey(s: MountainSummary, hours: WindowHours): number {
  const agreed = s.next?.[hours].agreed ?? null;
  if (agreed === null) return -1;
  return agreed < 1 ? 0 : agreed;
}

export function sortBySnow(list: MountainSummary[], hours: WindowHours): MountainSummary[] {
  const keys = [hours, ...WINDOWS.filter((w) => w !== hours)];
  return [...list].sort((a, b) => {
    for (const key of keys) {
      const diff = snowKey(b, key) - snowKey(a, key);
      if (diff !== 0) return diff;
    }
    return a.mountain.name.localeCompare(b.mountain.name);
  });
}

/** Names the snowiest mountain. Old forecasts are left out. */
export function headline(list: MountainSummary[], hours: WindowHours, now = Date.now()) {
  const current = list.filter((s) => !isStale(s, now) && s.next?.[hours].agreed != null);
  if (current.length === 0) {
    return { title: 'No current forecasts', detail: 'Amounts below are old or missing.' };
  }
  const top = sortBySnow(current, hours)[0]!;
  const amount = top.next![hours].agreed!;
  if (amount >= 1) {
    return { title: `${inches(amount)} at ${top.mountain.name} in the next ${hours} hours`, detail: null };
  }
  const later = sortBySnow(current, 72)[0]!;
  const laterAmount = later.next![72].agreed ?? 0;
  return {
    title: `No mountain on this list shows an inch in the next ${hours} hours`,
    detail:
      hours !== 72 && laterAmount >= 1 ? `${later.mountain.name} shows ${inches(laterAmount)} within 72 hours.` : null,
  };
}
