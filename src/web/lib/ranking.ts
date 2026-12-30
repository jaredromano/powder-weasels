import type { MountainSummary } from '../../shared/types.ts';
import { inches, isStale } from './format.ts';
import { type Span, SPAN_GROUPS } from './outlook.ts';

function spanTotal(s: MountainSummary, span: Span): number | null {
  const agreed = SPAN_GROUPS[span].map((group) => s.outlook?.totals[group].agreed ?? null).filter((v) => v !== null);
  return agreed.length === 0 ? null : agreed.reduce((sum, v) => sum + v, 0);
}

/** Under an inch counts as nothing, so a trace now doesn't outrank a foot later. No data sorts last. */
function snowKey(s: MountainSummary, span: Span): number {
  const total = spanTotal(s, span);
  if (total === null) return -1;
  return total < 1 ? 0 : total;
}

export function sortBySnow(list: MountainSummary[], span: Span): MountainSummary[] {
  const keys: Span[] = [span, 5, 10];
  return [...list].sort((a, b) => {
    for (const key of keys) {
      const diff = snowKey(b, key) - snowKey(a, key);
      if (diff !== 0) return diff;
    }
    return a.mountain.name.localeCompare(b.mountain.name);
  });
}

/** Names the snowiest mountain. Old forecasts are left out. */
export function headline(list: MountainSummary[], span: Span, now = Date.now()) {
  const current = list.filter((s) => !isStale(s, now) && spanTotal(s, span) !== null);
  if (current.length === 0) {
    return { title: 'No current forecasts', detail: 'Amounts below are old or missing.' };
  }
  const top = sortBySnow(current, span)[0]!;
  const total = spanTotal(top, span)!;
  if (total < 1) {
    return {
      title: `No mountain on this list shows an inch in the next ${span} days`,
      detail: span === 10 ? null : laterSnow(current, span),
    };
  }
  if (span !== 10) return { title: `${inches(total)} at ${top.mountain.name} in the next ${span} days`, detail: null };

  const { days1to5, days6to10 } = top.outlook!.totals;
  const near = days1to5.agreed === null ? 'No agreed amount' : inches(days1to5.agreed);
  const far =
    days6to10.agreed === null ? 'with too little data after that' : `then ${inches(days6to10.agreed)} in days 6 to 10, which is less certain`;
  return { title: `Most snow in 10 days: ${top.mountain.name}`, detail: `${near} in the next 5 days, ${far}.` };
}

function laterSnow(list: MountainSummary[], span: 3 | 5): string | null {
  const within5 = sortBySnow(list, 5)[0]!;
  const total = spanTotal(within5, 5) ?? 0;
  if (span === 3 && total >= 1) return `${within5.mountain.name} shows ${inches(total)} within 5 days.`;
  const later = sortBySnow(list, 10)[0]!;
  const far = later.outlook!.totals.days6to10.agreed ?? 0;
  return far >= 1 ? `${later.mountain.name} shows ${inches(far)} in days 6 to 10, but that is less certain.` : null;
}
