import { type Context, Hono } from 'hono';
import {
  BANDS,
  FORECAST_DAYS,
  MODELS,
  STALE_AFTER_HOURS,
  WINDOWS,
  type Band,
  type Conditions,
  type DayForecast,
  type Mountain,
  type MountainDetail,
  type MountainSummary,
  type RecentSnow,
  type SnowRange,
  type WindowHours,
} from '../../shared/types.ts';
import { MOUNTAINS, MOUNTAINS_BY_ID } from '../../shared/mountains.ts';
import { stationMissedSnow } from '../../shared/snow-math.ts';
import type { AppEnv, Env } from '../env.ts';
import {
  type HourlyByModel,
  type HourlySnow,
  loadForecast,
  modelsOnly,
  nextWindow,
  rangeOf,
  type StoredForecast,
} from '../lib/forecast-store.ts';
import { fail } from '../lib/http.ts';
import { localDays, type LocalDay } from '../lib/local-days.ts';
import type { StoredConditions } from '../lib/snotel.ts';
import { hasNearStation, PAST_DAYS, pastGroups, type StoredHistory, toPastDays } from '../lib/snow-history.ts';

// During a long SNOTEL outage, old readings would otherwise pass for current conditions.
const CONDITIONS_MAX_AGE = 48 * 3600;
// Gains for today and the last 24 hours end at the latest depth reading, so an old one would miss too much.
const GAIN_MAX_AGE = 6 * 3600;

/** Raise it when the list's shape changes, so rows saved by the previous release aren't served. */
export const LIST_VERSION = 2;

type Outlook = NonNullable<MountainSummary['outlook']>;

export const forecastRoutes = new Hono<AppEnv>();

// Raise the version when the answer's shape changes: phones may still hold a copy of the old one. For the list, raise LIST_VERSION too.
forecastRoutes.get('/v2/mountains', async (c) => {
  const now = Math.floor(Date.now() / 1000);
  const { results } = await c.env.DB.prepare('SELECT mountain_id, summary_json FROM list_rows WHERE version = ? AND expires_at > ?')
    .bind(LIST_VERSION, now)
    .all<{ mountain_id: string; summary_json: string }>();
  const rows = new Map(results.map((r) => [r.mountain_id, r.summary_json]));
  // None are missing unless the list job isn't running or it is just past a mountain's midnight.
  const missing = MOUNTAINS.filter((m) => !rows.has(m.id));
  for (const { summary } of await listMountains(c.env, now, missing)) rows.set(summary.mountain.id, JSON.stringify(summary));

  // Rows are up to 4 minutes old, so an answer stays within about 5.
  cachePublicly(c, 60);
  // Joined as text: parsing and writing it all again would use up the CPU limit.
  return c.body(`[${MOUNTAINS.map((m) => rows.get(m.id)).join()}]`, 200, { 'Content-Type': 'application/json' });
});

/** `dayEnd` is the mountain's next midnight. */
export async function listMountains(
  env: Env,
  now: number,
  mountains: Mountain[],
): Promise<{ summary: MountainSummary; dayEnd: number }[]> {
  if (mountains.length === 0) return [];
  const ids = JSON.stringify(mountains.map((m) => m.id));
  // SQLite pulls out the summit snowfall, so the Worker doesn't spend its CPU limit parsing every full forecast.
  const [forecasts, conditions, histories] = await env.DB.batch([
    env.DB.prepare(
      `SELECT mountain_id, fetched_at, json_extract(data_json, '$.startHour') AS start_hour,
              json_extract(data_json, '$.snowIn.summit') AS summit
       FROM forecasts WHERE data_json IS NOT NULL AND mountain_id IN (SELECT value FROM json_each(?))`,
    ).bind(ids),
    env.DB.prepare(
      'SELECT mountain_id, data_json FROM conditions WHERE data_json IS NOT NULL AND mountain_id IN (SELECT value FROM json_each(?))',
    ).bind(ids),
    env.DB.prepare(
      `SELECT mountain_id, json_extract(data_json, '$.dates', '$.snowIn.summit') AS summit
       FROM snow_history WHERE data_json IS NOT NULL AND mountain_id IN (SELECT value FROM json_each(?))`,
    ).bind(ids),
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
  const calendars = new Map([...new Set(mountains.map((m) => m.timezone))].map((zone) => [zone, calendar(zone, now)]));

  return mountains.map((mountain) => {
    const { pastDates, days } = calendars.get(mountain.timezone)!;
    const row = forecastRows.get(mountain.id);
    const snow = row && (JSON.parse(row.summit) as HourlySnow);
    return {
      summary: summary(
        mountain,
        now,
        row?.fetched_at,
        snow ? toOutlook(snow, row.start_hour, days, now) : null,
        snow ? last24h(snow, row.start_hour, now) : null,
        conditionRows.get(mountain.id),
        historyRows.get(mountain.id),
        pastDates,
      ),
      dayEnd: days[0]!.end,
    };
  });
}

forecastRoutes.get('/v2/mountains/:id', async (c) => {
  const mountain = MOUNTAINS_BY_ID.get(c.req.param('id'));
  if (!mountain) return fail(c, 404, 'not_found', 'Mountain not found.');

  const now = Math.floor(Date.now() / 1000);
  const { pastDates, days } = calendar(mountain.timezone, now);
  const today = days[0]!;
  const [forecast, conditionsJson, historyJson, digest] = await Promise.all([
    loadForecast(c.env, mountain.id),
    c.env.DB.prepare('SELECT data_json FROM conditions WHERE mountain_id = ?').bind(mountain.id).first<string>('data_json'),
    c.env.DB.prepare('SELECT data_json FROM snow_history WHERE mountain_id = ?').bind(mountain.id).first<string>('data_json'),
    c.env.DB.prepare(
      // Template text only repeats the numbers on the page.
      "SELECT text, fetched_at FROM digests WHERE mountain_id = ? AND digest_date = ? AND source = 'gemini'",
    )
      .bind(mountain.id, today.date)
      .first<{ text: string; fetched_at: number }>(),
  ]);

  const data = forecast?.data;
  const outlooks = data && perBand((band) => toOutlook(data.snowIn[band], data.startHour, days, now));
  const conditions = conditionsJson ? (JSON.parse(conditionsJson) as StoredConditions) : undefined;
  const history = historyJson ? (JSON.parse(historyJson) as StoredHistory) : null;
  // After midnight, the stored gain is yesterday's until the next refresh.
  const hasGainToday =
    conditions?.gainToday?.date === today.date && now - Date.parse(conditions.observedAt) / 1000 <= GAIN_MAX_AGE;
  cachePublicly(c, 300);
  return c.json<MountainDetail>({
    ...summary(
      mountain,
      now,
      forecast?.fetchedAt,
      outlooks?.summit ?? null,
      data ? last24h(data.snowIn.summit, data.startHour, now) : null,
      conditions,
      history ? { dates: history.dates, summit: history.snowIn.summit } : undefined,
      pastDates,
    ),
    nextByBand: data ? perBand((band) => byWindow((hours) => nextWindow(data, band, now, hours))) : null,
    totalsByBand: outlooks ? perBand((band) => outlooks[band].totals) : null,
    days: data && outlooks ? dayForecasts(data, days, outlooks) : [],
    todaySoFar: {
      date: today.date,
      estimate: data ? perBand((band) => rangeOf(modelsOnly(data.snowIn[band]), data.startHour, today.start, now)) : null,
      stationGainIn: hasGainToday ? conditions.gainToday!.gainIn : null,
    },
    pastDays: toPastDays(pastDates, history, conditions?.gainsIn),
    digest: digest && { text: digest.text, forecastAt: new Date(digest.fetched_at * 1000).toISOString() },
  });
});

function cachePublicly(c: Context, seconds: number) {
  c.header('Cache-Control', `public, max-age=${seconds}`);
}

function calendar(timezone: string, now: number) {
  const days = localDays(timezone, now, PAST_DAYS + FORECAST_DAYS, -PAST_DAYS);
  return { pastDates: days.slice(0, PAST_DAYS).map((d) => d.date), days: days.slice(PAST_DAYS) };
}

function byWindow(range: (hours: WindowHours) => SnowRange) {
  return Object.fromEntries(WINDOWS.map((hours) => [hours, range(hours)])) as Record<WindowHours, SnowRange>;
}

function perBand<T>(value: (band: Band) => T) {
  return Object.fromEntries(BANDS.map((band) => [band, value(band)])) as Record<Band, T>;
}

/** Today counts from now. Days the forecast doesn't cover are null. */
function toOutlook(snow: HourlySnow, startHour: number, days: LocalDay[], now: number): Outlook {
  const range = (first: number, last: number) =>
    rangeOf(last > 5 ? modelsOnly(snow) : snow, startHour, first === 1 ? now : days[first - 1]!.start, days[last - 1]!.end);
  return {
    days: days.map(({ date }, i) => ({ date, snow: range(i + 1, i + 1) })),
    totals: { days1to5: range(1, 5), days6to10: range(6, 10) },
  };
}

const last24h = (snow: HourlySnow, startHour: number, now: number) =>
  rangeOf(modelsOnly(snow), startHour, now - 24 * 3600, now);

function summary(
  mountain: Mountain,
  now: number,
  fetchedAt: number | undefined,
  outlook: Outlook | null,
  models24h: SnowRange | null,
  stored: StoredConditions | undefined,
  history: { dates: string[]; summit: HourlyByModel } | undefined,
  pastDates: string[],
): MountainSummary {
  const { gainsIn, gainToday, ...conditions } = stored ?? {};
  const observedAt = stored ? Date.parse(stored.observedAt) / 1000 : 0;
  const measured = hasNearStation(mountain) && now - observedAt <= GAIN_MAX_AGE ? stored?.depthChange24hIn : null;
  const recent24h: RecentSnow['last24h'] =
    measured != null && !stationMissedSnow(measured, models24h)
      ? { amountIn: Math.max(0, measured), source: 'station' }
      : models24h?.agreed != null
        ? { amountIn: models24h.agreed, source: 'models' }
        : null;
  return {
    mountain,
    forecastAt: fetchedAt ? new Date(fetchedAt * 1000).toISOString() : null,
    stale: !fetchedAt || now - fetchedAt > STALE_AFTER_HOURS * 3600,
    outlook,
    conditions: stored && now - observedAt <= CONDITIONS_MAX_AGE ? (conditions as Conditions) : null,
    recent: { last24h: recent24h, groups: pastGroups(mountain, pastDates, history ?? null, gainsIn) },
  };
}

function dayForecasts(data: StoredForecast, days: LocalDay[], outlooks: Record<Band, Outlook>): DayForecast[] {
  return days.map((day, i) => {
    const hours = (day.end - day.start) / 3600;
    const first = (day.start - data.startHour) / 3600;
    /** The whole day's readings, or null if any is missing. */
    const readings = (values: (number | null)[]) => {
      const slice = values.slice(first, first + hours);
      return slice.length < hours || slice.includes(null) ? null : (slice as number[]);
    };
    const across = (byModel: HourlyByModel, pick: (values: number[]) => number) =>
      median(MODELS.flatMap((m) => {
        const values = readings(byModel[m]);
        return values ? [pick(values)] : [];
      }));
    const max = (values: number[]) => Math.max(...values);
    const freezing = readings(data.freezingLevelFt);
    return {
      date: day.date,
      snow: perBand((band) => outlooks[band].days[i]!.snow),
      summitHighF: across(data.summitTempF, max),
      summitLowF: across(data.summitTempF, (values) => Math.min(...values)),
      summitMaxWindMph: across(data.summitWindMph, max),
      freezingLevelMaxFt: freezing && max(freezing),
    };
  });
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = values.toSorted((a, b) => a - b);
  const mid = sorted.length >> 1;
  const value = sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
  return Math.round(value * 10) / 10;
}
