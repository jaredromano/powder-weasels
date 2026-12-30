import type { Conditions, Mountain } from '../../shared/types.ts';
import { localDays } from './local-days.ts';
import { PAST_DAYS, type StationGains } from './snow-history.ts';

export type StoredConditions = Conditions & {
  /** Whole past days only. */
  gainsIn: StationGains;
  /** From midnight to the latest depth reading. Kept apart because the day wasn't over yet. */
  gainToday: { date: string; gainIn: number } | null;
};

interface StationData {
  stationTriplet: string;
  data: { stationElement: { elementCode: string }; values: Reading[] }[];
}

interface Reading {
  date: string;
  value?: number | null;
}

const HOUR = 3600;
const DAY = 24 * HOUR;
const MAX_JUMP_IN = 10;

/** Conditions by mountain id. Null when its station has reported nothing in the last 24 hours. */
export async function fetchConditions(mountains: Mountain[], now: number): Promise<Map<string, StoredConditions | null>> {
  const stationTriplets = [...new Set(mountains.map((m) => m.snotel!.triplet))].join();
  const [depths, others] = await Promise.all([
    fetchReadings(stationTriplets, 'SNWD', now, PAST_DAYS + 2),
    fetchReadings(stationTriplets, 'WTEQ,TOBS', now, 2),
  ]);
  const elements = (triplet: string) => [...(depths.get(triplet) ?? []), ...(others.get(triplet) ?? [])];
  return new Map(mountains.map((m) => [m.id, toConditions(m, elements(m.snotel!.triplet), now)]));
}

async function fetchReadings(stationTriplets: string, elements: string, now: number, days: number) {
  const params = new URLSearchParams({
    stationTriplets,
    elements,
    duration: 'HOURLY',
    // In station time, so UTC dates a day wide of what is needed cover any station.
    beginDate: stationDate(now - days * DAY, 0),
    endDate: stationDate(now + DAY, 0),
  });
  const res = await fetch(`https://wcc.sc.egov.usda.gov/awdbRestApi/services/v1/data?${params}`, {
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`SNOTEL ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const body = await res.json<StationData[]>();
  if (!Array.isArray(body) || body.length === 0) throw new Error('SNOTEL returned no stations');
  return new Map(body.map((s) => [s.stationTriplet, s.data]));
}

function toConditions(mountain: Mountain, data: StationData['data'], now: number): StoredConditions | null {
  const station = mountain.snotel!;
  // Station clocks never observe DST. Every Alaska station is UTC-9 and the rest are UTC-8 (`dataTimeZone`).
  const offset = station.triplet.includes(':AK:') ? -9 : -8;
  const lookup = (code: string) => {
    const all = data.find((d) => d.stationElement.elementCode === code)?.values ?? [];
    const values = code === 'SNWD' ? withoutSpikes(all) : all;
    const byDate = new Map(values.map((v) => [v.date, v.value]));
    /** The first of these hours that has a reading. */
    return (hours: number[]) => {
      for (const at of hours) {
        const value = byDate.get(stationDate(at, offset));
        if (typeof value === 'number') return { at, value };
      }
      return null;
    };
  };

  const thisHour = Math.floor(now / HOUR) * HOUR;
  const lastDay = Array.from({ length: 24 }, (_, i) => thisHour - i * HOUR);
  const findDepth = lookup('SNWD');
  const depth = findDepth(lastDay);
  const swe = lookup('WTEQ')(lastDay);
  const temp = lookup('TOBS')(lastDay);
  const observed = depth ?? swe ?? temp;
  if (!observed) return null;

  const depthNear = (at: number) => findDepth([0, -1, 1, -2, 2, -3, 3].map((h) => at + h * HOUR));
  const change = (seconds: number) => {
    if (!depth) return null;
    const before = depthNear(depth.at - seconds);
    return before && depth.value - before.value;
  };
  const gainsIn: StationGains = {};
  const days = localDays(mountain.timezone, now, PAST_DAYS + 1, -PAST_DAYS);
  const today = days.pop()!;
  for (const day of days) {
    const start = depthNear(day.start);
    const end = depthNear(day.end);
    if (start && end) gainsIn[day.date] = Math.max(0, end.value - start.value);
  }
  const midnight = depthNear(today.start);
  return {
    stationName: station.name,
    stationElevationFt: station.elevationFt,
    distanceMi: station.distanceMi,
    observedAt: new Date(observed.at * 1000).toISOString(),
    depthIn: depth?.value ?? null,
    depthChange24hIn: change(DAY),
    depthChange7dIn: change(7 * DAY),
    sweIn: swe?.value ?? null,
    tempF: temp?.value ?? null,
    gainsIn,
    gainToday:
      depth && midnight && depth.at > midnight.at
        ? { date: today.date, gainIn: Math.max(0, depth.value - midnight.value) }
        : null,
  };
}

/** Depth sensors sometimes report several feet too much for an hour. Drops readings far from the median of the five before. */
function withoutSpikes(readings: Reading[]): Reading[] {
  const numeric = readings.filter((r): r is { date: string; value: number } => typeof r.value === 'number');
  return numeric.filter(({ value }, i) => {
    const before = numeric.slice(Math.max(0, i - 5), i).map((r) => r.value).sort((a, b) => a - b);
    return before.length < 3 || Math.abs(value - before[before.length >> 1]!) <= MAX_JUMP_IN;
  });
}

/** Formats a time the way the API does: "2026-12-29 14:00". */
function stationDate(ts: number, utcOffsetHours: number): string {
  return new Date((ts + utcOffsetHours * HOUR) * 1000).toISOString().slice(0, 16).replace('T', ' ');
}
