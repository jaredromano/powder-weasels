import {
  BANDS,
  MODELS,
  type Band,
  type ModelId,
  type Mountain,
  type MountainSummary,
  type PastDay,
} from '../../shared/types.ts';
import { rangeFrom } from './forecast-store.ts';
import { localDays } from './local-days.ts';
import { getLocations, MODEL_NAMES } from './open-meteo.ts';

const PAST_DAYS = 7;
// Farther stations often sit in another valley, so they don't speak for the mountain in the list.
const NEAR_STATION_MI = 10;

type DailyByModel = Record<ModelId, (number | null)[]>;

/** What the models calculate fell on each local date, in inches. */
export interface StoredHistory {
  dates: string[];
  snowIn: Record<Band, DailyByModel>;
}

/** Rise in station depth by local date. Days without readings at both ends are left out. */
export type StationGains = Record<string, number>;

export const pastDays = (timezone: string, now: number) => localDays(timezone, now, PAST_DAYS, -PAST_DAYS);

export const pastDates = (timezone: string, now: number) => pastDays(timezone, now).map((d) => d.date);

export async function fetchHistory(mountains: Mountain[]): Promise<Map<string, StoredHistory>> {
  const locations = mountains.flatMap((mountain) => BANDS.map((band) => ({ mountain, band })));
  const results = await getLocations(locations, {
    daily: 'snowfall_sum',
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
        snowIn: { base: perModel(base, dates.length), mid: perModel(mid, dates.length), summit: perModel(summit, dates.length) },
      });
    } catch (err) {
      console.error('bad snow history', mountain.id, err);
    }
  });
  return histories;
}

function perModel(daily: Record<string, unknown> | undefined, days: number): DailyByModel {
  const read = (model: ModelId) => {
    const values = daily?.[`snowfall_sum_${MODEL_NAMES[model]}`];
    return Array.from({ length: days }, (_, i) => {
      const cm: unknown = Array.isArray(values) ? values[i] : null;
      return typeof cm === 'number' ? Math.round((cm / 2.54) * 100) / 100 : null;
    });
  };
  return { gfs: read('gfs'), ecmwf: read('ecmwf'), gem: read('gem') };
}

/** The last seven whole days, newest first. */
export function toPastDays(
  mountain: Mountain,
  now: number,
  history: StoredHistory | null,
  gains: StationGains | undefined,
): PastDay[] {
  const days = pastDays(mountain.timezone, now).reverse();
  return days.map(({ date }) => {
    const i = history?.dates.indexOf(date) ?? -1;
    const at = (band: Band) => rangeFrom(byModel((m) => history!.snowIn[band][m][i] ?? null));
    return {
      date,
      estimate: i < 0 ? null : { base: at('base'), mid: at('mid'), summit: at('summit') },
      stationGainIn: gains?.[date] ?? null,
    };
  });
}

/** One number for the list: the nearby station if it has every day, else the models at the summit. */
export function pastWeek(
  mountain: Mountain,
  dates: string[],
  history: { dates: string[]; summit: DailyByModel } | null,
  gains: StationGains | undefined,
): MountainSummary['pastWeek'] {
  if (mountain.snotel && mountain.snotel.distanceMi <= NEAR_STATION_MI) {
    const amountIn = sum(dates.map((date) => gains?.[date]));
    if (amountIn !== null) return { amountIn, source: 'station' };
  }
  if (!history) return null;
  const indexes = dates.map((date) => history.dates.indexOf(date));
  const { agreed } = rangeFrom(byModel((m) => sum(indexes.map((i) => history.summit[m][i]))));
  return agreed === null ? null : { amountIn: agreed, source: 'models' };
}

function byModel<T>(value: (model: ModelId) => T): Record<ModelId, T> {
  return Object.fromEntries(MODELS.map((m) => [m, value(m)])) as Record<ModelId, T>;
}

/** Null if any day is missing, since a partial total reads as a dry week. */
function sum(values: (number | null | undefined)[]): number | null {
  let total = 0;
  for (const value of values) {
    if (value == null) return null;
    total += value;
  }
  return Math.round(total * 100) / 100;
}
