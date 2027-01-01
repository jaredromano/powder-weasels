import { BANDS, type Band, type Mountain } from '../../shared/types.ts';
import type { SnowForecast } from './forecast-store.ts';

export interface NwsSnow {
  /** The elevations it can speak for. */
  bands: Band[];
  periods: { start: number; hours: number; snowIn: number }[];
}

const HOUR = 3600;
const API = 'https://api.weather.gov/';
const CANADA = new Set(['Alberta', 'British Columbia', 'Quebec']);
const MAX_FT_BELOW = 1500;
/** Enough for the next 5 days until the forecast is replaced. Where offices stop after 3 days, it would come and go. */
const MIN_HOURS_AHEAD = 132;

export const hasNws = ({ region }: Mountain) => !CANADA.has(region);

/** The National Weather Service's snowfall forecast. */
export async function fetchNwsSnow(mountain: Mountain): Promise<NwsSnow> {
  const point = await getJson<{ properties?: { forecastGridData?: unknown } }>(`${API}points/${mountain.lat},${mountain.lon}`);
  const gridUrl = point.properties?.forecastGridData;
  if (typeof gridUrl !== 'string' || !gridUrl.startsWith(API)) throw new Error('no NWS grid address');
  return parseGrid(mountain, await getJson<Grid>(gridUrl));
}

interface Grid {
  properties: {
    elevation: { unitCode: string; value: number };
    snowfallAmount: { uom?: string; values: { validTime: string; value: number | null }[] };
  };
}

function parseGrid(mountain: Mountain, { properties: { elevation, snowfallAmount } }: Grid): NwsSnow {
  if (snowfallAmount.uom !== 'wmoUnit:mm' || elevation.unitCode !== 'wmoUnit:m') throw new Error('unexpected NWS units');
  const periods = snowfallAmount.values.flatMap(({ validTime, value }) => {
    const [, start, days, hours] = /^(.+)\/P(?:(\d+)D)?(?:T(\d+)H)?$/.exec(validTime) ?? [];
    const length = Number(days ?? 0) * 24 + Number(hours ?? 0);
    const from = Date.parse(start ?? '') / 1000;
    if (Number.isNaN(from) || length === 0) throw new Error(`unexpected NWS period ${validTime}`);
    return typeof value === 'number' ? [{ start: from, hours: length, snowIn: value / 25.4 }] : [];
  });
  const elevationFt = elevation.value * 3.28084;
  return { bands: BANDS.filter((band) => elevationFt - mountain.elevationFt[band] <= MAX_FT_BELOW), periods };
}

/** Adds it as a source, if it reaches far enough ahead. */
export function addNwsSnow(forecast: SnowForecast, nws: NwsSnow, now: number): void {
  const hourly: (number | null)[] = [];
  for (const { start, hours, snowIn } of nws.periods) {
    for (let h = 0; h < hours; h++) {
      const i = (start - forecast.startHour) / HOUR + h;
      if (i >= 0 && i < forecast.snowIn.summit.gfs.length) hourly[i] = Math.round((snowIn / hours) * 1000) / 1000;
    }
  }
  const snow = Array.from(hourly, (value) => value ?? null);
  if (forecast.startHour + snow.length * HOUR < now + MIN_HOURS_AHEAD * HOUR) return;
  for (const band of nws.bands) forecast.snowIn[band].nws = snow;
}

/** Tries twice, because the service often fails for a moment. */
async function getJson<T>(url: string, retry = true): Promise<T> {
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'snow-forecast-app', Accept: 'application/geo+json' },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`NWS ${res.status}`);
    return await res.json<T>();
  } catch (err) {
    if (!retry) throw err;
    return getJson<T>(url, false);
  }
}
