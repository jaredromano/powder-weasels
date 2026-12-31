import type { Mountain } from '../../shared/types.ts';

export type PassFilter = 'any' | 'ikon' | 'epic';
export const ALL_REGIONS = '';

const regionsOf = (m: Mountain) => m.region.split(' / ');
const onPass = (m: Mountain, pass: PassFilter) => pass === 'any' || m[pass];

export const matches = (m: Mountain, pass: PassFilter, region: string) =>
  onPass(m, pass) && (region === ALL_REGIONS || regionsOf(m).includes(region));

/** The chosen region stays listed even when no mountain on the pass is in it. */
export function regionOptions(mountains: Mountain[], pass: PassFilter, chosen: string) {
  const counts = new Map<string, number>(chosen === ALL_REGIONS ? [] : [[chosen, 0]]);
  for (const m of mountains.filter((m) => onPass(m, pass)))
    for (const region of regionsOf(m)) counts.set(region, (counts.get(region) ?? 0) + 1);
  return [...counts].map(([region, count]) => ({ region, count })).sort((a, b) => a.region.localeCompare(b.region));
}
