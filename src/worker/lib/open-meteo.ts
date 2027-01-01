import { FORECAST_DAYS, MODELS, type Band, type ModelId, type Mountain } from '../../shared/types.ts';
import type { HourlyByModel, StoredForecast } from './forecast-store.ts';
import { localDays, type LocalDay } from './local-days.ts';
import { snowInches, snowShare } from './snow-depth.ts';

export const MODEL_NAMES: Record<ModelId, string> = {
  gfs: 'gfs_seamless',
  ecmwf: 'ecmwf_ifs025',
  gem: 'gem_seamless',
};

const FT_PER_M = 3.28084;
const F_PER_FT = 0.00357; // 6.5 °C per km

/** Usual heights of these pressure levels. */
const LEVELS = [
  { hPa: 850, ft: 4780 },
  { hPa: 700, ft: 9880 },
  { hPa: 600, ft: 13800 },
];
/** Lower hills don't reach the wind up there. */
const HIGH_SUMMIT_FT = 5000;

type Hourly = Record<string, unknown>;

/** Starts with yesterday, for the last 24 hours. A mountain with unusable data is logged and left out. */
export async function fetchForecasts(mountains: Mountain[], now: number): Promise<Map<string, StoredForecast>> {
  const days = mountains.map((m) => localDays(m.timezone, now, FORECAST_DAYS + 1, -1));
  const levels = new Set(mountains.flatMap((m) => levelsAround(m)).map((l) => `wind_speed_${l.hPa}hPa`));
  const results = await getHourly(mountains, days, ['snowfall', 'temperature_2m', 'wind_gusts_10m', 'freezing_level_height', ...levels]);

  const forecasts = new Map<string, StoredForecast>();
  mountains.forEach((mountain, i) => {
    try {
      forecasts.set(mountain.id, toStored(mountain, results[i], days[i]!));
    } catch (err) {
      console.error('bad forecast data', mountain.id, err);
    }
  });
  return forecasts;
}

/** One request for all summits, covering each one's local days. Results come back in the same order. */
export async function getHourly(mountains: Mountain[], days: LocalDay[][], variables: string[]): Promise<(Hourly | undefined)[]> {
  const params = new URLSearchParams({
    latitude: mountains.map((m) => m.lat).join(),
    longitude: mountains.map((m) => m.lon).join(),
    elevation: mountains.map((m) => Math.round(m.elevationFt.summit / FT_PER_M)).join(),
    models: Object.values(MODEL_NAMES).join(),
    hourly: variables.join(),
    timeformat: 'unixtime',
    timezone: 'GMT',
    start_hour: isoHour(Math.min(...days.map((d) => d[0]!.start))),
    end_hour: isoHour(Math.max(...days.map((d) => d.at(-1)!.end))),
  });
  const res = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`Open-Meteo ${res.status}: ${(await res.text()).slice(0, 200)}`);

  const body = await res.json<unknown>();
  const results = (Array.isArray(body) ? body : [body]) as ({ hourly?: Hourly } | null)[];
  if (results.length !== mountains.length) {
    throw new Error(`Open-Meteo returned ${results.length} locations, expected ${mountains.length}`);
  }
  return results.map((r) => r?.hourly);
}

function toStored(mountain: Mountain, hourly: Hourly | undefined, days: LocalDay[]): StoredForecast {
  const { snowIn, summitTempF, read } = toSnow(mountain, hourly, days);
  return {
    startHour: days[0]!.start,
    snowIn,
    summitTempF,
    summitWindMph: perModel((name) => summitGusts(mountain, name, read)),
    freezingLevelFt: read(`freezing_level_height_${MODEL_NAMES.gfs}`, (m) => Math.round(m * FT_PER_M)),
  };
}

/** Hourly snow at each elevation. All three come from the summit's weather, so they show the same storm. */
export function toSnow(mountain: Mountain, hourly: Hourly | undefined, days: LocalDay[]) {
  const startHour = days[0]!.start;
  const hours = (days.at(-1)!.end - startHour) / 3600;
  const read = reader(hourly, startHour, hours);
  // Snowfall is stamped at the end of the hour it fell in. The other values are readings at the stamp.
  const readSnow = reader(hourly, startHour + 3600, hours);
  const summitTempF = perModel((name) => read(`temperature_2m_${name}`, (c) => round(c * 1.8 + 32, 10)));
  const summitCm = perModel((name) => readSnow(`snowfall_${name}`, (cm) => cm));
  if (MODELS.every((m) => summitCm[m].every((v) => v === null))) throw new Error('no snowfall');

  const snow = (band: Band) => {
    const warmerF = (mountain.elevationFt.summit - mountain.elevationFt[band]) * F_PER_FT;
    return perModel((_, model) => {
      const tempF = summitTempF[model].map((t) => (t === null ? null : t + warmerF));
      const cm = summitCm[model].map((v, i) => (v === null || band === 'summit' ? v : v * snowShare(tempF[i]!)));
      return days.flatMap((day) => {
        const first = (day.start - startHour) / 3600;
        const dayCm = cm.slice(first, (day.end - startHour) / 3600);
        const total = dayCm.reduce<number>((sum, value) => sum + (value ?? 0), 0);
        return dayCm.map((value, i) => (value === null ? null : round(snowInches(mountain, value, tempF[first + i]!, total), 1000)));
      });
    });
  };
  return { snowIn: { base: snow('base'), mid: snow('mid'), summit: snow('summit') }, summitTempF, read };
}

/** The models smooth mountains out, so their wind near the ground is far too light for a high summit. */
function summitGusts(mountain: Mountain, model: string, read: ReturnType<typeof reader>): (number | null)[] {
  const mph = (kmh: number) => kmh / 1.609344;
  const gusts = read(`wind_gusts_10m_${model}`, mph);
  const [below, above] = levelsAround(mountain).map((l) => ({ ft: l.ft, wind: read(`wind_speed_${l.hPa}hPa_${model}`, mph) }));
  return gusts.map((gust, i) => {
    const low = below?.wind[i] ?? null;
    const high = above?.wind[i] ?? null;
    const aloft = low === null || high === null ? null : low + ((high - low) * (mountain.elevationFt.summit - below!.ft)) / (above!.ft - below!.ft);
    return gust === null && aloft === null ? null : round(Math.max(gust ?? 0, aloft ?? 0), 10);
  });
}

function levelsAround({ elevationFt: { summit } }: Mountain) {
  if (summit < HIGH_SUMMIT_FT) return [];
  return summit > LEVELS[1]!.ft ? LEVELS.slice(1) : LEVELS.slice(0, 2);
}

function perModel(make: (name: string, model: ModelId) => (number | null)[]): HourlyByModel {
  return { gfs: make(MODEL_NAMES.gfs, 'gfs'), ecmwf: make(MODEL_NAMES.ecmwf, 'ecmwf'), gem: make(MODEL_NAMES.gem, 'gem') };
}

/** Reads `hours` values stamped from `firstStamp` on. They are found by timestamp, so gaps upstream become nulls. */
function reader(hourly: Hourly | undefined, firstStamp: number, hours: number) {
  const time = hourly?.time;
  if (!hourly || !Array.isArray(time)) throw new Error('missing hourly.time');
  const indexByStamp = new Map(time.map((stamp, i) => [stamp, i]));
  const indexes = Array.from({ length: hours }, (_, i) => indexByStamp.get(firstStamp + i * 3600) ?? -1);
  return (name: string, convert: (value: number) => number): (number | null)[] => {
    const values = hourly[name];
    return indexes.map((i) => {
      const value: unknown = Array.isArray(values) ? values[i] : null;
      return typeof value === 'number' ? convert(value) : null;
    });
  };
}

function isoHour(ts: number): string {
  return new Date(ts * 1000).toISOString().slice(0, 16);
}

/** `steps` is 10 for one decimal and 1000 for three. */
function round(value: number, steps: number): number {
  return Math.round(value * steps) / steps;
}
