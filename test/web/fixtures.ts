import {
  type Band,
  type Conditions,
  type DayForecast,
  type Me,
  type ModelId,
  type Mountain,
  type MountainDetail,
  type MountainSummary,
  type SnowRange,
  WINDOWS,
  type WindowHours,
} from '../../src/shared/types.ts';

type Totals = [gfs: number | null, ecmwf: number | null, gem: number | null];

export function range(...[gfs, ecmwf, gem]: Totals): SnowRange {
  const byModel: Record<ModelId, number | null> = { gfs, ecmwf, gem };
  const totals = [gfs, ecmwf, gem].filter((v) => v !== null).sort((a, b) => b - a);
  return { byModel, high: totals[0] ?? null, low: totals.at(-1) ?? null, agreed: totals[1] ?? null };
}

const scaled = (totals: Totals, by: number) => range(...(totals.map((v) => (v === null ? null : v * by)) as Totals));

export function windows(...totals: [Totals, Totals, Totals]): Record<WindowHours, SnowRange> {
  return Object.fromEntries(WINDOWS.map((w, i) => [w, range(...totals[i]!)])) as Record<WindowHours, SnowRange>;
}

export function mountain(id: string, name: string, region: string, overrides: Partial<Mountain> = {}): Mountain {
  return {
    id,
    name,
    region,
    lat: 40.6,
    lon: -111.6,
    timezone: 'America/Denver',
    elevationFt: { base: 7760, mid: 9400, summit: 11000 },
    snotel: { triplet: '766:UT:SNTL', name: 'Snowbird', elevationFt: 9177, distanceMi: 1.6 },
    ikon: false,
    reportUrl: 'https://example.com/report',
    ...overrides,
  };
}

export function conditions(now: number, overrides: Partial<Conditions> = {}): Conditions {
  return {
    stationName: 'Snowbird',
    stationElevationFt: 9177,
    distanceMi: 1.6,
    observedAt: new Date(now - 2 * 3_600_000).toISOString(),
    depthIn: 64,
    depthChange24hIn: 7,
    depthChange7dIn: -3,
    sweIn: 18.4,
    tempF: 19,
    ...overrides,
  };
}

export function summary(now: number, m: Mountain, overrides: Partial<MountainSummary> = {}): MountainSummary {
  return {
    mountain: m,
    forecastAt: new Date(now - 100 * 60_000).toISOString(),
    stale: false,
    next: windows([0, 0, 0], [0, 0, 0], [0, 0, 0]),
    conditions: conditions(now),
    pastWeek: { amountIn: 13, source: 'station' },
    ...overrides,
  };
}

/** Covers a storm, model disagreement, a trace, dry, one or no models, an old and a missing forecast. */
export function mountainList(now: number): MountainSummary[] {
  return [
    summary(now, mountain('alta', 'Alta', 'Utah'), { next: windows([12, 9, 15], [18, 14, 24], [20, 16, 28]) }),
    summary(now, mountain('snowbird', 'Snowbird', 'Utah'), { next: windows([10, 6, 14], [17, 11, 22], [19, 13, 26]) }),
    summary(now, mountain('jackson-hole', 'Jackson Hole', 'Wyoming'), {
      next: windows([2, 0, 7], [8, 3, 12], [11, 9, 14]),
      conditions: conditions(now, { depthIn: 48 }),
    }),
    summary(now, mountain('arapahoe-basin', 'Arapahoe Basin', 'Colorado'), {
      next: windows([0.3, 0, 0.6], [1.2, 0.4, 2.1], [4, 3, 6]),
      conditions: conditions(now, { depthIn: null }),
    }),
    summary(now, mountain('palisades', 'Palisades Tahoe', 'California', { snotel: null }), { conditions: null }),
    summary(now, mountain('whistler', 'Whistler Blackcomb', 'British Columbia', { snotel: null }), {
      next: windows([5, null, null], [9, null, null], [null, null, null]),
      conditions: null,
    }),
    summary(now, mountain('mt-baker', 'Mt. Baker', 'Washington'), {
      next: windows([6, 7, 6], [8, 9, 8], [8, 9, 8]),
      forecastAt: new Date(now - 19 * 3_600_000).toISOString(),
      stale: true,
    }),
    summary(now, mountain('big-sky', 'Big Sky', 'Montana'), { next: null, forecastAt: null, stale: true }),
  ];
}

export function mountainDetail(now: number, overrides: Partial<MountainDetail> = {}): MountainDetail {
  const base = mountainList(now)[1]!;
  const byBand = (t: Totals): Record<Band, SnowRange> => ({
    summit: range(...t),
    mid: scaled(t, 0.8),
    base: scaled(t, 0.4),
  });
  const totals: Totals[] = [
    [4, 2, 6],
    [9, 6, 13],
    [2, 1.4, 3],
    [0, 0, 0],
    [0.4, 0, 1.2],
    [7, 0, null],
    [3, null, null],
  ];
  const localDay = (offset: number) =>
    new Intl.DateTimeFormat('sv-SE', { timeZone: base.mountain.timezone }).format(now + offset * 86_400_000);
  const days: DayForecast[] = totals.map((t, i) => ({
    date: localDay(i),
    snow: byBand(t),
    summitHighF: i === 6 ? null : 18 + i * 3,
    summitLowF: i === 6 ? null : i * 3 - 4,
    summitMaxWindMph: i === 5 ? null : 45 - i * 4,
    freezingLevelMaxFt: i === 6 ? null : 4230 + i * 1100,
  }));
  return {
    ...base,
    nextByBand: {
      summit: base.next!,
      mid: windows([8, 5, 11], [13, 9, 17], [15, 10, 20]),
      base: windows([3, 2, 5], [6, 4, 8], [6, 5, 9]),
    },
    days,
    pastDays: [],
    digest: {
      text: 'Snow picks up tonight and peaks tomorrow, with cold, light snow up high and strong wind on the ridges. It dries out by Thursday.',
      forecastAt: base.forecastAt!,
    },
    ...overrides,
  };
}

export const me: Me = {
  id: 'm1',
  displayName: 'Sam',
  timezone: 'America/Denver',
  digestEnabled: false,
  follows: [{ mountainId: 'arapahoe-basin', thresholdIn: 6, windowHours: 48, band: 'summit' }],
  pushDevices: 0,
};
