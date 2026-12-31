import { BANDS, FORECAST_DAYS, MODELS, type Band, type ModelId, type Mountain } from '../../shared/types.ts';
import type { HourlyByModel, StoredForecast } from './forecast-store.ts';
import { localDays, type LocalDay } from './local-days.ts';
import { snowInches } from './snow-depth.ts';

export const MODEL_NAMES: Record<ModelId, string> = {
  gfs: 'gfs_seamless',
  ecmwf: 'ecmwf_ifs025',
  gem: 'gem_seamless',
};

const FT_PER_M = 3.28084;
const F_PER_FT = 0.00357; // 6.5 °C per km

type Hourly = Record<string, unknown>;

/** Starts with yesterday, for the last 24 hours. A mountain with unusable data is logged and left out. */
export async function fetchForecasts(mountains: Mountain[], now: number): Promise<Map<string, StoredForecast>> {
  const days = mountains.map((m) => localDays(m.timezone, now, FORECAST_DAYS + 1, -1));
  const period = {
    timeformat: 'unixtime',
    timezone: 'GMT',
    start_hour: isoHour(Math.min(...days.map((d) => d[0]!.start))),
    end_hour: isoHour(Math.max(...days.map((d) => d.at(-1)!.end))),
  };
  // Weather is only shown for the summit. Asking for it at every band used too much CPU time.
  const [snow, weather] = await Promise.all([
    getLocations(mountains.flatMap((mountain) => BANDS.map((band) => ({ mountain, band }))), { hourly: 'snowfall', ...period }),
    getLocations(mountains.map((mountain) => ({ mountain, band: 'summit' })), {
      hourly: 'temperature_2m,wind_speed_10m,freezing_level_height',
      ...period,
    }),
  ]);

  const forecasts = new Map<string, StoredForecast>();
  mountains.forEach((mountain, i) => {
    try {
      const [base, mid, summit] = snow.slice(i * BANDS.length).map((r) => r?.hourly);
      forecasts.set(mountain.id, toStored(mountain, { base, mid, summit }, weather[i]?.hourly, days[i]!));
    } catch (err) {
      console.error('bad forecast data', mountain.id, err);
    }
  });
  return forecasts;
}

/** One request for all locations. Results come back in the same order. */
export async function getLocations(
  locations: { mountain: Mountain; band: Band }[],
  query: Record<string, string>,
): Promise<({ hourly?: Hourly; daily?: Record<string, unknown> } | null)[]> {
  const params = new URLSearchParams({
    latitude: locations.map((l) => l.mountain.lat).join(),
    longitude: locations.map((l) => l.mountain.lon).join(),
    elevation: locations.map((l) => Math.round(l.mountain.elevationFt[l.band] / FT_PER_M)).join(),
    models: Object.values(MODEL_NAMES).join(),
    ...query,
  });
  const res = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`Open-Meteo ${res.status}: ${(await res.text()).slice(0, 200)}`);

  const body = await res.json<unknown>();
  const results = Array.isArray(body) ? body : [body];
  if (results.length !== locations.length) {
    throw new Error(`Open-Meteo returned ${results.length} locations, expected ${locations.length}`);
  }
  return results;
}

function toStored(
  mountain: Mountain,
  snowByBand: Record<Band, Hourly | undefined>,
  weather: Hourly | undefined,
  days: LocalDay[],
): StoredForecast {
  const startHour = days[0]!.start;
  const hours = (days.at(-1)!.end - startHour) / 3600;

  const read = reader(weather, startHour, hours);
  const summitTempF = perModel((m) => read(`temperature_2m_${m}`, (c) => round(c * 1.8 + 32, 10)));
  const snow = (band: Band) => {
    // Snowfall is stamped at the end of the hour it fell in. The other values are readings at the stamp.
    const readSnow = reader(snowByBand[band], startHour + 3600, hours);
    const warmerF = (mountain.elevationFt.summit - mountain.elevationFt[band]) * F_PER_FT;
    return perModel((name, model) => {
      const cm = readSnow(`snowfall_${name}`, (value) => value);
      return days.flatMap((day) => {
        const first = (day.start - startHour) / 3600;
        const dayCm = cm.slice(first, (day.end - startHour) / 3600);
        const total = dayCm.reduce<number>((sum, value) => sum + (value ?? 0), 0);
        return dayCm.map((value, i) => {
          const tempF = summitTempF[model][first + i] ?? null;
          return value === null ? null : round(snowInches(mountain, value, tempF === null ? null : tempF + warmerF, total), 1000);
        });
      });
    });
  };
  const stored: StoredForecast = {
    startHour,
    snowIn: { base: snow('base'), mid: snow('mid'), summit: snow('summit') },
    summitTempF,
    summitWindMph: perModel((m) => read(`wind_speed_10m_${m}`, (kmh) => round(kmh / 1.609344, 10))),
    freezingLevelFt: read(`freezing_level_height_${MODEL_NAMES.gfs}`, (m) => Math.round(m * FT_PER_M)),
  };
  for (const band of BANDS) {
    if (MODELS.every((m) => stored.snowIn[band][m].every((v) => v === null))) throw new Error(`no ${band} snowfall`);
  }
  return stored;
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
