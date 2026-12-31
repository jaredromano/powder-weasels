import {
  BANDS,
  MODELS,
  type Band,
  type ModelId,
  type Mountain,
  type PastDay,
  type PastPeriod,
  type RecentSnow,
} from '../../shared/types.ts';
import { rangeFrom, stationMissedSnow, sum } from '../../shared/snow-math.ts';
import { getLocations, MODEL_NAMES } from './open-meteo.ts';
import { snowInches } from './snow-depth.ts';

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

export async function fetchHistory(mountains: Mountain[]): Promise<Map<string, StoredHistory>> {
  const locations = mountains.flatMap((mountain) => BANDS.map((band) => ({ mountain, band })));
  const results = await getLocations(locations, {
    daily: 'snowfall_sum,temperature_2m_mean',
    past_days: String(PAST_DAYS),
    forecast_days: '1',
    timezone: locations.map((l) => l.mountain.timezone).join(),
  });
  const histories = new Map<string, StoredHistory>();
  mountains.forEach((mountain, i) => {
    try {
      const [base, mid, summit] = results.slice(i * BANDS.length).map((r) => r?.daily);
      const dates = summit?.time;
      if (!Array.isArray(dates)) throw new Error('missing daily.time');
      histories.set(mountain.id, {
        dates,
        snowIn: {
          base: perModel(mountain, base, dates.length),
          mid: perModel(mountain, mid, dates.length),
          summit: perModel(mountain, summit, dates.length),
        },
      });
    } catch (err) {
      console.error('bad snow history', mountain.id, err);
    }
  });
  return histories;
}

function perModel(mountain: Mountain, daily: Record<string, unknown> | undefined, days: number): DailyByModel {
  const at = (name: string, i: number) => {
    const values = daily?.[name];
    const value: unknown = Array.isArray(values) ? values[i] : null;
    return typeof value === 'number' ? value : null;
  };
  const read = (model: ModelId) =>
    Array.from({ length: days }, (_, i) => {
      const cm = at(`snowfall_sum_${MODEL_NAMES[model]}`, i);
      const tempC = at(`temperature_2m_mean_${MODEL_NAMES[model]}`, i);
      return cm === null ? null : Math.round(snowInches(mountain, cm, tempC === null ? null : tempC * 1.8 + 32, cm) * 100) / 100;
    });
  return { gfs: read('gfs'), ecmwf: read('ecmwf'), gem: read('gem') };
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
