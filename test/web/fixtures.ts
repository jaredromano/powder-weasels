import {
  type Band,
  BANDS,
  type Conditions,
  type DayForecast,
  FORECAST_DAYS,
  type GroupTotals,
  type Me,
  MODELS,
  type ModelId,
  type Mountain,
  type MountainDetail,
  type MountainSummary,
  type PastSource,
  type RecentSnow,
  type SnowRange,
  WINDOWS,
  type WindowHours,
} from '../../src/shared/types.ts';
import { localDate } from '../../src/web/lib/format.ts';

type Totals = [gfs: number | null, ecmwf: number | null, gem: number | null];

export function range(...[gfs, ecmwf, gem]: Totals): SnowRange {
  const byModel: Record<ModelId, number | null> = { gfs, ecmwf, gem };
  const totals = [gfs, ecmwf, gem].filter((v) => v !== null).sort((a, b) => b - a);
  return { byModel, high: totals[0] ?? null, low: totals.at(-1) ?? null, agreed: totals[1] ?? null };
}

const scaled = ({ byModel: { gfs, ecmwf, gem } }: SnowRange, by: number) =>
  range(...([gfs, ecmwf, gem].map((v) => (v === null ? null : v * by)) as Totals));

export function windows(...totals: [Totals, Totals, Totals]): Record<WindowHours, SnowRange> {
  return Object.fromEntries(WINDOWS.map((w, i) => [w, range(...totals[i]!)])) as Record<WindowHours, SnowRange>;
}

export function localDay(now: number, offset: number, timezone = 'America/Denver'): string {
  return new Date(Date.parse(localDate(timezone, now)) + offset * 86_400_000).toISOString().slice(0, 10);
}

function groupTotals(days: SnowRange[]): GroupTotals {
  const total = (from: number, to: number) =>
    range(
      ...(MODELS.map((m) =>
        days.slice(from, to).reduce<number | null>((sum, { byModel }) => {
          const value = byModel[m];
          return sum === null || value === null ? null : sum + value;
        }, 0),
      ) as Totals),
    );
  return { days1to5: total(0, 5), days6to10: total(5, 10) };
}

export function outlook(now: number, daily: Totals[], timezone?: string): NonNullable<MountainSummary['outlook']> {
  const snow = Array.from({ length: FORECAST_DAYS }, (_, i) => range(...(daily[i] ?? [0, 0, 0])));
  return {
    days: snow.map((s, i) => ({ date: localDay(now, i, timezone), snow: s })),
    totals: groupTotals(snow),
  };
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
    epic: false,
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

/** Ten daily amounts, oldest first. */
export function recent(now: number, last24h: number | null, daily: (number | null)[], source: PastSource = 'station'): RecentSnow {
  const period = (from: number): RecentSnow['groups']['days1to5'] => {
    const days = Array.from({ length: 5 }, (_, i) => ({ date: localDay(now, from + i - 10), amountIn: daily[from + i] ?? null }));
    const missing = days.some((d) => d.amountIn === null);
    return { source, days, totalIn: missing ? null : days.reduce((sum, d) => sum + d.amountIn!, 0) };
  };
  return {
    last24h: last24h === null ? null : { amountIn: last24h, source },
    groups: { days6to10: period(0), days1to5: period(5) },
  };
}

export function summary(now: number, m: Mountain, overrides: Partial<MountainSummary> = {}): MountainSummary {
  return {
    mountain: m,
    forecastAt: new Date(now - 100 * 60_000).toISOString(),
    stale: false,
    outlook: outlook(now, [], m.timezone),
    conditions: conditions(now),
    recent: recent(now, 7, [0, 0, 4, 1, 0, 0, 5, 0, 6, 2]),
    ...overrides,
  };
}

const NONE: Totals = [null, null, null];

export function mountainList(now: number): MountainSummary[] {
  const old = { forecastAt: new Date(now - 47 * 3_600_000).toISOString(), stale: true };
  return [
    summary(now, mountain('alta', 'Alta', 'Utah', { ikon: true }), {
      outlook: outlook(now, [[4, 3, 5], [12, 9, 15], [6, 5, 9], [0.4, 0, 1], [0, 0, 0], [0, 2, 0], [8, 1, 0], [14, 4, 6], [3, 0, 2], [0, 1, null]]),
    }),
    summary(now, mountain('snowbird', 'Snowbird', 'Utah', { ikon: true }), {
      outlook: outlook(now, [[2, 1, 3], [10, 6, 14], [5, 4, 8], [0.3, 0, 0.7], [0, 0, 0], [0, 1, 0], [7, 0.5, 0], [12, 3, 5], [2, 0, 1], [0, 0.8, null]]),
    }),
    summary(now, mountain('jackson-hole', 'Jackson Hole', 'Wyoming', { ikon: true }), {
      outlook: outlook(now, [[0, 0, 0], [2, 0, 7], [6, 3, 5], [3, 6, 2], [1, 2, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [22, 0, 1], [18, 2, null]]),
      conditions: conditions(now, { depthIn: 48 }),
    }),
    summary(now, mountain('arapahoe-basin', 'Arapahoe Basin', 'Colorado', { ikon: true }), {
      outlook: outlook(now, [[0.3, 0, 0.6], [0.2, 0.1, 0.4]]),
      conditions: conditions(now, { depthIn: null }),
      recent: recent(now, 0, [0, 0, 0, 0, 0, 0, 0.4, 0, 0, 0]),
    }),
    summary(now, mountain('palisades', 'Palisades Tahoe', 'California', { ikon: true, snotel: null }), {
      outlook: outlook(now, [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0.5, 0], [4, 6, 3], [9, 12, 5]]),
      conditions: null,
      recent: recent(now, 2, [0, 0, 0, 0, null, 0, 0, 0, 1, 2], 'models'),
    }),
    summary(now, mountain('whistler', 'Whistler Blackcomb', 'British Columbia', { snotel: null }), {
      outlook: outlook(now, [[5, null, null], [4, null, null], [3, 2, null], NONE, [1, 1, 1], NONE, NONE, NONE, NONE, NONE]),
      conditions: null,
      recent: recent(now, null, [], 'models'),
    }),
    summary(now, mountain('mt-baker', 'Mt. Baker', 'Washington'), {
      outlook: outlook(now, [[6, 7, 6], [2, 2, 2], [0, 0, 0], [1, 2, 0], [3, 1, 2], [0, 0, 0], [0, 0, 0], [0, 1, null], NONE, NONE]),
      ...old,
    }),
    summary(now, mountain('big-sky', 'Big Sky', 'Montana'), { outlook: null, forecastAt: null, stale: true }),
  ];
}

export function mountainDetail(now: number, overrides: Partial<MountainDetail> = {}): MountainDetail {
  const base = mountainList(now)[1]!;
  const { days } = base.outlook!;
  const byBand = (r: SnowRange): Record<Band, SnowRange> => ({ summit: r, mid: scaled(r, 0.8), base: scaled(r, 0.4) });
  const past: Totals[] = [[1, 0.4, 2], [0, 0, 0], [6, 4, 9], NONE, [0.3, 0, 0.8], [0, 0, 0], [3, 3, 3]];
  const forecastDays: DayForecast[] = days.map(({ date, snow }, i) => ({
    date,
    snow: byBand(snow),
    summitHighF: i === 6 ? null : 18 + i * 3,
    summitLowF: i === 6 ? null : i * 3 - 4,
    summitMaxWindMph: i === 5 ? null : 45 - i * 4,
    freezingLevelMaxFt: i === 6 ? null : 4230 + i * 700,
  }));
  return {
    ...base,
    nextByBand: {
      summit: windows([10, 6, 14], [17, 11, 22], [19, 13, 26]),
      mid: windows([8, 5, 11], [13, 9, 17], [15, 10, 20]),
      base: windows([3, 2, 5], [6, 4, 8], [6, 5, 9]),
    },
    totalsByBand: Object.fromEntries(
      BANDS.map((band) => [band, groupTotals(forecastDays.map((d) => d.snow[band]))]),
    ) as MountainDetail['totalsByBand'],
    days: forecastDays,
    todaySoFar: { date: localDay(now, 0), estimate: byBand(range(2, 1, 4)), stationGainIn: 3 },
    pastDays: past.map((t, i) => ({
      date: localDay(now, -1 - i),
      estimate: byBand(range(...t)),
      stationGainIn: i === 2 ? null : [2, 0, 0, 5, 0.4, 0, 2][i]!,
    })),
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
  admin: false,
};
