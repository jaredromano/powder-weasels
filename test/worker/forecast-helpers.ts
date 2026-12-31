import { MOUNTAINS, MOUNTAINS_BY_ID } from '../../src/shared/mountains.ts';
import { MODELS, type Band, type ModelId, type Mountain } from '../../src/shared/types.ts';
import type { StoredForecast } from '../../src/worker/lib/forecast-store.ts';
import fixture from './fixtures/open-meteo.json';

export const utc = (iso: string) => Date.parse(iso) / 1000;

export function mountain(id: string, extra: Partial<Mountain> = {}): Mountain {
  return {
    id,
    name: id,
    region: 'Utah',
    lat: 40.5,
    lon: -111.6,
    timezone: 'America/Denver',
    elevationFt: { base: 8000, mid: 9500, summit: 11000 },
    snotel: { triplet: '766:UT:SNTL', name: 'Snowbird', elevationFt: 9177, distanceMi: 1.6 },
    ikon: false,
    epic: false,
    reportUrl: 'https://example.test/',
    ...extra,
  };
}

/** Swaps the catalog in place. vi.mock doesn't reach modules the Worker entry point has already loaded. */
export function useCatalog(mountains: Mountain[]) {
  MOUNTAINS.splice(0, MOUNTAINS.length, ...mountains);
  MOUNTAINS_BY_ID.clear();
  for (const m of mountains) MOUNTAINS_BY_ID.set(m.id, m);
}

const API_MODEL: Record<ModelId, string> = { gfs: 'gfs_seamless', ecmwf: 'ecmwf_ifs025', gem: 'gem_seamless' };

// Half an inch of water. At COLD_C, inland, it becomes 6.75" of snow.
export const STORM_CM = 0.5 * 7 * 2.54;
const COLD_C = -10;

type Values = (time: number, model: ModelId) => number | null;

/** One Open-Meteo location: 13 UTC days from two days ago, with the keys a real response has. */
export function openMeteoLocation(now: number, values: { snowCm?: Values; tempC?: Values; windKmh?: Values } = {}) {
  const start = Math.floor(now / 86400) * 86400 - 2 * 86400;
  const time = Array.from({ length: 13 * 24 }, (_, i) => start + i * 3600);
  const hourly: Record<string, (number | null)[]> = { time };
  for (const model of MODELS) {
    const name = API_MODEL[model];
    hourly[`snowfall_${name}`] = time.map((t) => values.snowCm?.(t, model) ?? (values.snowCm ? null : 0));
    hourly[`temperature_2m_${name}`] = time.map((t) => values.tempC?.(t, model) ?? (values.tempC ? null : COLD_C));
    hourly[`wind_speed_10m_${name}`] = time.map((t) => values.windKmh?.(t, model) ?? (values.windKmh ? null : 0));
    hourly[`freezing_level_height_${name}`] = time.map(() => (model === 'gfs' ? 1000 : null));
  }
  for (const key of Object.keys(fixture[0]!.hourly)) {
    if (!(key in hourly)) throw new Error(`helper lacks ${key}`);
  }
  return { latitude: 40.5, longitude: -111.6, elevation: 3216, hourly };
}

/** One Open-Meteo location with daily snowfall, the same for every model. */
export function openMeteoHistory(dates: string[], cm: (number | null)[], tempC = COLD_C) {
  const daily = MODELS.flatMap((m) => [
    [`snowfall_sum_${API_MODEL[m]}`, cm],
    [`temperature_2m_mean_${API_MODEL[m]}`, dates.map(() => tempC)],
  ]);
  return { daily: { time: dates, ...Object.fromEntries(daily) } };
}

/** A stored forecast with constant hourly values per model. */
export function storedForecast(
  startHour: number,
  hours: number,
  snow: Partial<Record<ModelId, number | null>> = {},
): StoredForecast {
  const perModel = (value: (m: ModelId) => number | null) => ({
    gfs: Array<number | null>(hours).fill(value('gfs')),
    ecmwf: Array<number | null>(hours).fill(value('ecmwf')),
    gem: Array<number | null>(hours).fill(value('gem')),
  });
  const band = (_: Band) => perModel((m) => (m in snow ? snow[m]! : 0));
  return {
    startHour,
    snowIn: { base: band('base'), mid: band('mid'), summit: band('summit') },
    summitTempF: perModel((m) => ({ gfs: 20, ecmwf: 24, gem: 30 })[m]),
    summitWindMph: perModel((m) => ({ gfs: 10, ecmwf: 40, gem: 20 })[m]),
    freezingLevelFt: Array<number>(hours).fill(5000),
  };
}
