// The API contract. Worker and web both import from here.
// Units on the wire: inches for snow, °F, mph, feet. Upstream metric values are converted on ingest.

export const BANDS = ['base', 'mid', 'summit'] as const;
export type Band = (typeof BANDS)[number];

export const MODELS = ['gfs', 'ecmwf', 'gem'] as const;
export type ModelId = (typeof MODELS)[number];
/** The National Weather Service forecast counts like a model but covers only some places and days. */
export type SourceId = ModelId | 'nws';

export const WINDOWS = [24, 48, 72] as const;
export type WindowHours = (typeof WINDOWS)[number];

export const FORECAST_DAYS = 10;

export const DAY_GROUPS = ['days1to5', 'days6to10'] as const;
export type DayGroup = (typeof DAY_GROUPS)[number];
export type GroupTotals = Record<DayGroup, SnowRange>;

export interface Mountain {
  id: string; // kebab-case slug
  name: string;
  region: string; // e.g. "Utah"
  lat: number;
  lon: number;
  timezone: string; // IANA
  elevationFt: Record<Band, number>;
  /** Nearest representative SNOTEL station, or null where there is none. */
  snotel: { triplet: string; name: string; elevationFt: number; distanceMi: number } | null;
  ikon: boolean; // on any Ikon Pass tier
  epic: boolean;
  /** Resort's own snow report page, for lift status and official totals. */
  reportUrl: string;
}

/** Snowfall over one period, by source. A model with missing hours in the period is null, and `nws` is left out. */
export interface SnowRange {
  byModel: Record<ModelId, number | null> & { nws?: number };
  low: number | null;
  high: number | null;
  /** The amount at least two sources reach: the second-highest total. Null with fewer than two. */
  agreed: number | null;
}

export interface Conditions {
  stationName: string;
  stationElevationFt: number;
  distanceMi: number;
  observedAt: string; // ISO UTC
  depthIn: number | null;
  /** Net depth change. Settling makes this lower than actual snowfall. */
  depthChange24hIn: number | null;
  depthChange7dIn: number | null;
  sweIn: number | null;
  tempF: number | null;
}

export type PastSource = 'station' | 'models';

export interface PastPeriod {
  source: PastSource;
  totalIn: number | null;
  days: { date: string; amountIn: number | null }[]; // oldest first
}

export interface RecentSnow {
  last24h: { amountIn: number; source: PastSource } | null;
  /** Whole local days before today, so yesterday overlaps the last 24 hours. */
  groups: Record<DayGroup, PastPeriod>;
}

export interface MountainSummary {
  mountain: Mountain;
  forecastAt: string | null; // ISO UTC, null before the first fetch
  stale: boolean; // forecast older than STALE_AFTER_HOURS, or missing
  /** At the summit. `days` holds FORECAST_DAYS entries from today, which counts from now. */
  outlook: { days: { date: string; snow: SnowRange }[]; totals: GroupTotals } | null;
  conditions: Conditions | null;
  recent: RecentSnow;
}

export interface PastDay {
  date: string; // YYYY-MM-DD in the mountain's timezone
  /** What the models calculate fell. Not a measurement. */
  estimate: Record<Band, SnowRange> | null;
  /** How much station depth rose that day, at least 0. Settling makes it lower than what fell. */
  stationGainIn: number | null;
}

export interface DayForecast {
  date: string; // YYYY-MM-DD in the mountain's timezone
  /** Today counts from now. The weather fields cover the whole day. */
  snow: Record<Band, SnowRange>;
  /** Median across available models, summit. */
  summitHighF: number | null;
  summitLowF: number | null;
  summitMaxWindMph: number | null;
  /** GFS only: other models don't publish it. */
  freezingLevelMaxFt: number | null;
}

export interface MountainDetail extends MountainSummary {
  nextByBand: Record<Band, Record<WindowHours, SnowRange>> | null;
  totalsByBand: Record<Band, GroupTotals> | null;
  days: DayForecast[];
  /** Today up to now: models from the forecast, station gain since midnight. */
  todaySoFar: PastDay;
  /** The last ten whole days, newest first. */
  pastDays: PastDay[];
  /** AI-written text from today's digest, and when the forecast it describes was fetched (ISO UTC). */
  digest: { text: string; forecastAt: string } | null;
}

export interface Follow {
  mountainId: string;
  thresholdIn: number; // 1–48
  windowHours: WindowHours;
  band: Band;
}

export interface Me {
  id: string;
  displayName: string;
  timezone: string;
  digestEnabled: boolean;
  follows: Follow[];
  pushDevices: number;
  admin: boolean;
}

export interface MemberInfo {
  id: string;
  displayName: string;
  joinedAt: string;
  pushDevices: number;
}

export interface SkiDay {
  mountainId: string;
  date: string; // YYYY-MM-DD
  people: { id: string; displayName: string }[];
}

export interface AppConfig {
  vapidPublicKey: string | null;
}

/** Every non-2xx API response has this body. */
export interface ApiError {
  error: { code: string; message: string };
}

/** Payload the service worker receives. */
export interface PushPayload {
  title: string;
  body: string;
  url: string; // same-origin path
  tag: string; // replaces an earlier notification with the same tag
}

export const STALE_AFTER_HOURS = 12;
