import type { Mountain } from '../../shared/types.ts';

const SOURCE_RATIO = 7;
const UNKNOWN_TEMP_F = 28;

/** How much of the summit's snow still falls as snow where it is this warm: all at 32°F, none at 35.6°F. */
export const snowShare = (tempF: number | null) => Math.min(1, Math.max(0, 1 - ((tempF ?? UNKNOWN_TEMP_F) - 32) / 3.6));

/** Replaces Open-Meteo's flat 7" of snow per inch of water. The numbers are fitted: see "Snow depth" in docs/DESIGN.md. */
export function snowInches(mountain: Mountain, sourceCm: number, tempF: number | null, sourceCmThatDay: number): number {
  if (sourceCm <= 0) return 0;
  const waterIn = (cm: number) => cm / 2.54 / SOURCE_RATIO;
  const cold = 13.5 - 0.28 * Math.max(0, (tempF ?? UNKNOWN_TEMP_F) - 17);
  const packing = Math.min(1.3, (waterIn(sourceCmThatDay) / 0.5) ** -0.2);
  const interior = mountain.lon > -121 && mountain.lon < -100;
  return waterIn(sourceCm) * Math.max(5, cold * packing * (interior ? 1 : 0.85));
}
