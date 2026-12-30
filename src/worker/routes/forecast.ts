import { type Context, Hono } from 'hono';
import {
  BANDS,
  MODELS,
  STALE_AFTER_HOURS,
  WINDOWS,
  type Band,
  type Conditions,
  type DayForecast,
  type Mountain,
  type MountainDetail,
  type MountainSummary,
  type SnowRange,
  type WindowHours,
} from '../../shared/types.ts';
import { MOUNTAINS, MOUNTAINS_BY_ID } from '../../shared/mountains.ts';
import type { AppEnv } from '../env.ts';
import {
  type HourlyByModel,
  loadForecasts,
  nextWindow,
  rangeOf,
  snowRange,
  type StoredForecast,
} from '../lib/forecast-store.ts';
import { fail } from '../lib/http.ts';
import { localDays, type LocalDay } from '../lib/local-days.ts';
import { FORECAST_DAYS } from '../lib/open-meteo.ts';
import type { StoredConditions } from '../lib/snotel.ts';
import { pastDates, pastWeek, type StoredHistory, toPastDays } from '../lib/snow-history.ts';

// During a long SNOTEL outage, old readings would otherwise pass for current conditions.
const CONDITIONS_MAX_AGE = 48 * 3600;

export const forecastRoutes = new Hono<AppEnv>();

forecastRoutes.get('/mountains', async (c) => {
  const now = Math.floor(Date.now() / 1000);
  // SQLite pulls out the summit snowfall, so the Worker doesn't spend its CPU limit parsing every full forecast.
  const [forecasts, conditions, histories] = await c.env.DB.batch([
    c.env.DB.prepare(
      `SELECT mountain_id, fetched_at, json_extract(data_json, '$.startHour') AS start_hour,
              json_extract(data_json, '$.snowIn.summit') AS summit
       FROM forecasts WHERE data_json IS NOT NULL`,
    ),
    c.env.DB.prepare('SELECT mountain_id, data_json FROM conditions WHERE data_json IS NOT NULL'),
    c.env.DB.prepare(
      `SELECT mountain_id, json_extract(data_json, '$.dates', '$.snowIn.summit') AS summit
       FROM snow_history WHERE data_json IS NOT NULL`,
    ),
  ]);
  const forecastRows = new Map(
    (forecasts!.results as { mountain_id: string; fetched_at: number; start_hour: number; summit: string }[]).map((r) => [
      r.mountain_id,
      r,
    ]),
  );
  const conditionRows = new Map(
    (conditions!.results as { mountain_id: string; data_json: string }[]).map((r) => [
      r.mountain_id,
      JSON.parse(r.data_json) as StoredConditions,
    ]),
  );
  const historyRows = new Map(
    (histories!.results as { mountain_id: string; summit: string }[]).map((r) => {
      const [dates, summit] = JSON.parse(r.summit) as [string[], HourlyByModel];
      return [r.mountain_id, { dates, summit }];
    }),
  );

  // Working out local dates is slow, so do it once per timezone.
  const datesByZone = new Map([...new Set(MOUNTAINS.map((m) => m.timezone))].map((zone) => [zone, pastDates(zone, now)]));

  cachePublicly(c);
  return c.json<MountainSummary[]>(
    MOUNTAINS.map((mountain) => {
      const row = forecastRows.get(mountain.id);
      const snow = row && (JSON.parse(row.summit) as HourlyByModel);
      return summary(
        mountain,
        now,
        row?.fetched_at,
        snow ? byWindow((hours) => rangeOf(snow, row.start_hour, now, now + hours * 3600)) : null,
        conditionRows.get(mountain.id),
        historyRows.get(mountain.id),
        datesByZone.get(mountain.timezone)!,
      );
    }),
  );
});

forecastRoutes.get('/mountains/:id', async (c) => {
  const mountain = MOUNTAINS_BY_ID.get(c.req.param('id'));
  if (!mountain) return fail(c, 404, 'not_found', 'Mountain not found.');

  const now = Math.floor(Date.now() / 1000);
  const days = localDays(mountain.timezone, now, FORECAST_DAYS);
  const [[forecast], conditionsJson, historyJson, digest] = await Promise.all([
    loadForecasts(c.env, [mountain.id]),
    c.env.DB.prepare('SELECT data_json FROM conditions WHERE mountain_id = ?').bind(mountain.id).first<string>('data_json'),
    c.env.DB.prepare('SELECT data_json FROM snow_history WHERE mountain_id = ?').bind(mountain.id).first<string>('data_json'),
    c.env.DB.prepare(
      // Template text only repeats the numbers on the page.
      "SELECT text, fetched_at FROM digests WHERE mountain_id = ? AND digest_date = ? AND source = 'gemini'",
    )
      .bind(mountain.id, days[0]!.date)
      .first<{ text: string; fetched_at: number }>(),
  ]);

  const data = forecast?.data;
  const nextByBand = data
    ? (Object.fromEntries(
        BANDS.map((band) => [band, byWindow((hours) => nextWindow(data, band, now, hours))]),
      ) as MountainDetail['nextByBand'])
    : null;
  const conditions = conditionsJson ? (JSON.parse(conditionsJson) as StoredConditions) : undefined;
  const history = historyJson ? (JSON.parse(historyJson) as StoredHistory) : null;
  cachePublicly(c);
  return c.json<MountainDetail>({
    ...summary(
      mountain,
      now,
      forecast?.fetchedAt,
      nextByBand?.summit ?? null,
      conditions,
      history ? { dates: history.dates, summit: history.snowIn.summit } : undefined,
      pastDates(mountain.timezone, now),
    ),
    nextByBand,
    days: data ? dayForecasts(data, days) : [],
    pastDays: toPastDays(mountain, now, history, conditions?.gainsIn),
    digest: digest && { text: digest.text, forecastAt: new Date(digest.fetched_at * 1000).toISOString() },
  });
});

function cachePublicly(c: Context) {
  c.header('Cache-Control', 'public, max-age=300');
}

function byWindow(range: (hours: WindowHours) => SnowRange) {
  return Object.fromEntries(WINDOWS.map((hours) => [hours, range(hours)])) as Record<WindowHours, SnowRange>;
}

function summary(
  mountain: Mountain,
  now: number,
  fetchedAt: number | undefined,
  next: MountainSummary['next'],
  stored: StoredConditions | undefined,
  history: { dates: string[]; summit: HourlyByModel } | undefined,
  weekDates: string[],
): MountainSummary {
  const { gainsIn, ...conditions } = stored ?? {};
  const observedAt = stored ? Date.parse(stored.observedAt) / 1000 : 0;
  return {
    mountain,
    forecastAt: fetchedAt ? new Date(fetchedAt * 1000).toISOString() : null,
    stale: !fetchedAt || now - fetchedAt > STALE_AFTER_HOURS * 3600,
    next,
    conditions: stored && now - observedAt <= CONDITIONS_MAX_AGE ? (conditions as Conditions) : null,
    pastWeek: pastWeek(mountain, weekDates, history ?? null, gainsIn),
  };
}

function dayForecasts(data: StoredForecast, days: LocalDay[]): DayForecast[] {
  const dataEnd = data.startHour + data.snowIn.summit.gfs.length * 3600;
  return days.flatMap((day, i) => {
    const isToday = i === 0;
    const start = isToday ? Math.max(day.start, data.startHour) : day.start;
    const end = isToday ? Math.min(day.end, dataEnd) : day.end;
    if (start >= end) return [];
    const snow = Object.fromEntries(BANDS.map((band) => [band, snowRange(data, band, start, end)])) as Record<Band, SnowRange>;
    if (!isToday && snow.summit.high === null) return [];

    /** The day's readings, or null if any is missing. */
    const readings = (values: (number | null)[]) => {
      const slice = values.slice((start - data.startHour) / 3600, (end - data.startHour) / 3600);
      return slice.includes(null) ? null : (slice as number[]);
    };
    const across = (byModel: HourlyByModel, pick: (values: number[]) => number) =>
      median(MODELS.flatMap((m) => {
        const values = readings(byModel[m]);
        return values ? [pick(values)] : [];
      }));
    const max = (values: number[]) => Math.max(...values);
    const freezing = readings(data.freezingLevelFt);
    return [
      {
        date: day.date,
        snow,
        summitHighF: across(data.summitTempF, max),
        summitLowF: across(data.summitTempF, (values) => Math.min(...values)),
        summitMaxWindMph: across(data.summitWindMph, max),
        freezingLevelMaxFt: freezing && max(freezing),
      },
    ];
  });
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = values.toSorted((a, b) => a - b);
  const mid = sorted.length >> 1;
  const value = sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
  return Math.round(value * 10) / 10;
}
