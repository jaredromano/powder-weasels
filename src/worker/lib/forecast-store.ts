import { MODELS, type Band, type ModelId, type SnowRange, type WindowHours } from '../../shared/types.ts';
import type { Env } from '../env.ts';

/** Hourly arrays share one index: entry i covers the hour starting at startHour + i * 3600. */
export interface StoredForecast {
  startHour: number; // unix seconds
  snowIn: Record<Band, Record<ModelId, (number | null)[]>>;
  summitTempF: Record<ModelId, (number | null)[]>;
  summitWindMph: Record<ModelId, (number | null)[]>;
  freezingLevelFt: (number | null)[]; // GFS
}

export interface LoadedForecast {
  mountainId: string;
  fetchedAt: number;
  data: StoredForecast;
}

/** Mountains without a stored forecast are left out. */
export async function loadForecasts(env: Env, mountainIds: string[]): Promise<LoadedForecast[]> {
  if (mountainIds.length === 0) return [];
  const { results } = await env.DB.prepare(
    `SELECT mountain_id, fetched_at, data_json FROM forecasts
     WHERE data_json IS NOT NULL AND fetched_at IS NOT NULL
       AND mountain_id IN (SELECT value FROM json_each(?))`,
  )
    .bind(JSON.stringify(mountainIds))
    .all<{ mountain_id: string; fetched_at: number; data_json: string }>();
  return results.map((row) => ({
    mountainId: row.mountain_id,
    fetchedAt: row.fetched_at,
    data: JSON.parse(row.data_json) as StoredForecast,
  }));
}

/** The part of a forecast the digest needs. */
export interface SummitForecast {
  startHour: number;
  snowIn: HourlyByModel;
  tempF: HourlyByModel;
  windMph: HourlyByModel;
}

/** Like loadForecasts, but SQLite pulls out the summit, so a run doesn't spend its CPU limit parsing full forecasts. */
export async function loadSummitForecasts(
  env: Env,
  mountainIds: string[],
): Promise<{ mountainId: string; fetchedAt: number; data: SummitForecast }[]> {
  const { results } = await env.DB.prepare(
    `SELECT mountain_id, fetched_at,
       json_extract(data_json, '$.startHour', '$.snowIn.summit', '$.summitTempF', '$.summitWindMph') AS summit
     FROM forecasts
     WHERE data_json IS NOT NULL AND fetched_at IS NOT NULL
       AND mountain_id IN (SELECT value FROM json_each(?))`,
  )
    .bind(JSON.stringify(mountainIds))
    .all<{ mountain_id: string; fetched_at: number; summit: string }>();
  return results.map((row) => {
    const [startHour, snowIn, tempF, windMph] = JSON.parse(row.summit) as [number, HourlyByModel, HourlyByModel, HourlyByModel];
    return { mountainId: row.mountain_id, fetchedAt: row.fetched_at, data: { startHour, snowIn, tempF, windMph } };
  });
}

export type HourlyByModel = Record<ModelId, (number | null)[]>;

/** Total of the hours overlapping [from, to), prorating partial hours. Null if any of them is missing. */
function total(values: (number | null)[], startHour: number, from: number, to: number): number | null {
  const first = Math.floor((from - startHour) / 3600);
  const last = Math.ceil((to - startHour) / 3600);
  if (first < 0 || last > values.length || last <= first) return null;
  let sum = 0;
  for (let i = first; i < last; i++) {
    const value = values[i];
    if (value == null) return null;
    const hour = startHour + i * 3600;
    sum += (value * (Math.min(to, hour + 3600) - Math.max(from, hour))) / 3600;
  }
  // Drops float noise, so ten hours of 0.1 reach a threshold of 1.
  return Math.round(sum * 1000) / 1000;
}

export function rangeOf(snow: HourlyByModel, startHour: number, from: number, to: number): SnowRange {
  const byModel = {} as SnowRange['byModel'];
  for (const model of MODELS) byModel[model] = total(snow[model], startHour, from, to);
  return rangeFrom(byModel);
}

export function rangeFrom(byModel: SnowRange['byModel']): SnowRange {
  const totals = Object.values(byModel).filter((v) => v !== null).sort((a, b) => b - a);
  return { byModel, low: totals.at(-1) ?? null, high: totals[0] ?? null, agreed: totals[1] ?? null };
}

export function snowRange(data: StoredForecast, band: Band, from: number, to: number): SnowRange {
  return rangeOf(data.snowIn[band], data.startHour, from, to);
}

export function nextWindow(data: StoredForecast, band: Band, now: number, hours: WindowHours): SnowRange {
  return snowRange(data, band, now, now + hours * 3600);
}
