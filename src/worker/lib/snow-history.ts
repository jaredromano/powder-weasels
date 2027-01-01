import {
  MODELS,
  type Band,
  type ModelId,
  type Mountain,
  type PastDay,
  type PastPeriod,
  type RecentSnow,
} from '../../shared/types.ts';
import { rangeFrom, stationMissedSnow, sum } from '../../shared/snow-math.ts';
import { localDays, type LocalDay } from './local-days.ts';
import { getHourly, toSnow } from './open-meteo.ts';

export const PAST_DAYS = 10;
// Farther stations often sit in another valley, so they don't speak for the mountain in the list.
const NEAR_STATION_MI = 10;

export const hasNearStation = ({ snotel }: Mountain) => snotel !== null && snotel.distanceMi <= NEAR_STATION_MI;

type DailyByModel = Record<ModelId, (number | null)[]>;

/** What the models calculate fell on each local date, in inches. */
export interface StoredHistory {
  dates: string[];
  snowIn: Record<Band, DailyByModel>;
}

/** Rise in station depth by local date. Days without readings at both ends are left out. */
export type StationGains = Record<string, number>;

/** The last ten local days and today, each from midnight to midnight. */
export async function fetchHistory(mountains: Mountain[], now: number): Promise<Map<string, StoredHistory>> {
  const days = mountains.map((m) => localDays(m.timezone, now, PAST_DAYS + 1, -PAST_DAYS));
  const results = await getHourly(mountains, days, ['snowfall', 'temperature_2m']);
  const histories = new Map<string, StoredHistory>();
  mountains.forEach((mountain, i) => {
    try {
      const { snowIn } = toSnow(mountain, results[i], days[i]!);
      const daily = (band: Band) => byModel((m) => dayTotals(snowIn[band][m], days[i]!));
      histories.set(mountain.id, {
        dates: days[i]!.map((d) => d.date),
        snowIn: { base: daily('base'), mid: daily('mid'), summit: daily('summit') },
      });
    } catch (err) {
      console.error('bad snow history', mountain.id, err);
    }
  });
  return histories;
}

/** A day with a missing hour is null. */
function dayTotals(hourly: (number | null)[], days: LocalDay[]): (number | null)[] {
  return days.map((day) => {
    const total = sum(hourly.slice((day.start - days[0]!.start) / 3600, (day.end - days[0]!.start) / 3600));
    return total === null ? null : Math.round(total * 100) / 100;
  });
}

/** Newest first. */
export function toPastDays(dates: string[], history: StoredHistory | null, gains: StationGains | undefined): PastDay[] {
  return dates.toReversed().map((date) => {
    const i = history?.dates.indexOf(date) ?? -1;
    const at = (band: Band) => rangeFrom(byModel((m) => history!.snowIn[band][m][i] ?? null));
    return {
      date,
      estimate: i < 0 ? null : { base: at('base'), mid: at('mid'), summit: at('summit') },
      stationGainIn: gains?.[date] ?? null,
    };
  });
}

export function pastGroups(
  mountain: Mountain,
  dates: string[],
  history: { dates: string[]; summit: DailyByModel } | null,
  gains: StationGains | undefined,
): RecentSnow['groups'] {
  const nearGains = hasNearStation(mountain) ? gains : undefined;
  const period = (group: string[]): PastPeriod => {
    const indexes = group.map((date) => history?.dates.indexOf(date) ?? -1);
    const models = (over: number[]) => rangeFrom(byModel((m) => sum(over.map((i) => history?.summit[m][i]))));
    const estimates = indexes.map((i) => models([i]));
    const measured = group.map((date, i) => {
      const gainIn = nearGains?.[date];
      return gainIn === undefined || stationMissedSnow(gainIn, estimates[i]!) ? null : gainIn;
    });
    const measuredTotal = sum(measured);
    const [source, totalIn, amounts] =
      measuredTotal !== null
        ? (['station', measuredTotal, measured] as const)
        : (['models', models(indexes).agreed, estimates.map((e) => e.agreed)] as const);
    return { source, totalIn, days: group.map((date, i) => ({ date, amountIn: amounts[i]! })) };
  };
  return { days1to5: period(dates.slice(-5)), days6to10: period(dates.slice(-10, -5)) };
}

function byModel<T>(value: (model: ModelId) => T): Record<ModelId, T> {
  return Object.fromEntries(MODELS.map((m) => [m, value(m)])) as Record<ModelId, T>;
}
