import { rangeFrom } from '../../shared/snow-math.ts';
import { MODELS, type Band, type ModelId, type SnowRange, type SourceId, type WindowHours } from '../../shared/types.ts';
import type { Env } from '../env.ts';

/** Hourly arrays share one index: entry i covers the hour starting at startHour + i * 3600. */
export interface StoredForecast {
  startHour: number; // unix seconds
  snowIn: Record<Band, HourlySnow>;
  summitTempF: Record<ModelId, (number | null)[]>;
  /** Gusts. */
  summitWindMph: Record<ModelId, (number | null)[]>;
  freezingLevelFt: (number | null)[]; // GFS
}

export type SnowForecast = Pick<StoredForecast, 'startHour' | 'snowIn'>;

export interface Loaded<T> {
  mountainId: string;
  fetchedAt: number;
  data: T;
}

export async function loadForecast(env: Env, mountainId: string): Promise<Loaded<StoredForecast> | null> {
  const row = await env.DB.prepare(
    'SELECT fetched_at, data_json FROM forecasts WHERE mountain_id = ? AND data_json IS NOT NULL AND fetched_at IS NOT NULL',
  )
    .bind(mountainId)
    .first<{ fetched_at: number; data_json: string }>();
  return row && { mountainId, fetchedAt: row.fetched_at, data: JSON.parse(row.data_json) as StoredForecast };
}

export interface SummitForecast {
  startHour: number;
  snowIn: HourlySnow;
  tempF: HourlyByModel;
  windMph: HourlyByModel;
}

export async function loadSnowForecasts(env: Env, mountainIds: string[]): Promise<Loaded<SnowForecast>[]> {
  return loadParts(env, mountainIds, "json_object('startHour', data_json -> '$.startHour', 'snowIn', data_json -> '$.snowIn')");
}

/** What the digest covers: 72 hours of snow, which can touch 73, and 24 hours of weather. */
export async function loadSummitForecasts(env: Env, mountainIds: string[], now: number): Promise<Loaded<SummitForecast>[]> {
  const skipped = `max(0, (${now} - (data_json ->> '$.startHour')) / 3600)`;
  const next = (hours: number, path: string, sources: readonly SourceId[] = MODELS) => {
    const byModel = sources.map(
      (m) => `'${m}', json((SELECT json_group_array(value) FROM json_each(data_json, '${path}.${m}')
        WHERE key >= ${skipped} AND key < ${skipped} + ${hours}))`,
    );
    return `json_object(${byModel.join()})`;
  };
  return loadParts(
    env,
    mountainIds,
    `json_object('startHour', (data_json ->> '$.startHour') + ${skipped} * 3600,
       'snowIn', ${next(73, '$.snowIn.summit', [...MODELS, 'nws'])}, 'tempF', ${next(24, '$.summitTempF')}, 'windMph', ${next(24, '$.summitWindMph')})`,
  );
}

/** SQLite pulls out the parts, so a run doesn't spend its CPU limit parsing full forecasts. */
async function loadParts<T>(env: Env, mountainIds: string[], partsSql: string): Promise<Loaded<T>[]> {
  if (mountainIds.length === 0) return [];
  const { results } = await env.DB.prepare(
    `SELECT mountain_id, fetched_at, ${partsSql} AS parts
     FROM forecasts
     WHERE data_json IS NOT NULL AND fetched_at IS NOT NULL
       AND mountain_id IN (SELECT value FROM json_each(?))`,
  )
    .bind(JSON.stringify(mountainIds))
    .all<{ mountain_id: string; fetched_at: number; parts: string }>();
  return results.map((row) => ({ mountainId: row.mountain_id, fetchedAt: row.fetched_at, data: JSON.parse(row.parts) as T }));
}

export type HourlyByModel = Record<ModelId, (number | null)[]>;
/** `nws` ends with its last forecast hour, and is missing where it doesn't count. */
export type HourlySnow = HourlyByModel & { nws?: (number | null)[] };

/** Total of the hours overlapping [from, to), prorating partial hours. Null if any of them is missing. */
function total(values: (number | null)[], startHour: number, from: number, to: number): number | null {
  const first = Math.floor((from - startHour) / 3600);
  const last = Math.ceil((to - startHour) / 3600);
  if (first < 0 || last > values.length || last <= first) return null;
  let sum = 0;
  for (let i = first; i < last; i++) {
    const value = values[i];
    if (value == null) return null;
    sum += value;
  }
  sum -= (values[first]! * (from - startHour - first * 3600)) / 3600;
  sum -= (values[last - 1]! * (startHour + last * 3600 - to)) / 3600;
  // Drops float noise, so ten hours of 0.1 reach a threshold of 1.
  return Math.round(sum * 1000) / 1000;
}

export function rangeOf(snow: HourlySnow, startHour: number, from: number, to: number): SnowRange {
  const byModel = {} as SnowRange['byModel'];
  for (const model of MODELS) byModel[model] = total(snow[model], startHour, from, to);
  const nws = snow.nws && total(snow.nws, startHour, from, to);
  if (nws != null) byModel.nws = nws;
  return rangeFrom(byModel);
}

/** For periods the Weather Service doesn't cover to the end, or only by chance: the past and days 6-10. */
export function modelsOnly({ gfs, ecmwf, gem }: HourlySnow): HourlyByModel {
  return { gfs, ecmwf, gem };
}

export function snowRange(data: SnowForecast, band: Band, from: number, to: number): SnowRange {
  return rangeOf(data.snowIn[band], data.startHour, from, to);
}

export function nextWindow(data: SnowForecast, band: Band, now: number, hours: WindowHours): SnowRange {
  return snowRange(data, band, now, now + hours * 3600);
}
