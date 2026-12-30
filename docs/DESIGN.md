# Powder Weasels design

An installable web app (PWA) for a small group of friends: snowfall forecasts by elevation, measured snowpack, storm alerts, a daily digest and a "who's in" list. Android and iPhone, no app store.

## Architecture

One Cloudflare Worker serves the React app (static assets), the `/api` routes and four cron jobs. Data lives in D1. It must fit the Workers **free plan**: per invocation about 10 ms CPU, 50 external subrequests and 50 D1 queries. Use `DB.batch` and joins, never a query per row.

| Path | Holds |
|---|---|
| `src/shared/types.ts` | API contract. Both sides import it |
| `src/shared/mountains.ts` | Mountain catalog (static data, not in D1) |
| `src/worker/routes/` | HTTP routes, thin |
| `src/worker/jobs/` | Cron jobs: `refresh`, `alerts`, `digest` |
| `src/worker/lib/` | Upstream clients, stores, push, auth |
| `src/web/` | React app |
| `public/` | `sw.js`, `manifest.webmanifest`, icons |
| `migrations/` | D1 schema |
| `scripts/` | VAPID keys, icons, catalog check |
| `test/` | `worker` and `web` unit tests, `e2e` browser tests |

Web requests never trigger upstream calls; they read what cron stored. Public traffic therefore can't burn API quota.

## Forecast rules

- Source: Open-Meteo `/v1/forecast`, models `gfs_seamless`, `ecmwf_ifs025`, `gem_seamless`, 10 days, hourly `snowfall` (cm), `temperature_2m`, `wind_speed_10m`, `freezing_level_height` (m, GFS only; null for the others). Multiple comma-separated locations plus a matching `elevation` list return an array in request order. A single location returns an object.
- Hourly snowfall is the sum of the **preceding** hour: a value stamped 06:00 fell 05:00-06:00. Store entry i as the hour starting at `startHour + i*3600`.
- Request `timeformat=unixtime` and `timezone=GMT`, so hours are plain UTC. Group into days using the mountain's IANA timezone (DST days have 23 or 25 hours).
- Request from local midnight today to the end of the tenth local day (`start_hour`, `end_hour`). `forecast_days=10` would count UTC days and lose part of today. Match values by timestamp, so gaps upstream become nulls.
- Convert to inches, °F, mph and feet on ingest. Round only for display.
- A model's total for a period is null if any hour in it is missing. A partial total reads as a small storm. Prorate a partial hour at either end.
- `agreed` = second-highest model total = the amount at least two models reach. Null with fewer than two models.
- `days` always has ten entries once there is a forecast. A day the stored data no longer covers has null ranges, never 0.
- Jobs and the list route let SQLite extract only the series they need. The alerts job loads `startHour` and `snowIn`.
- The elevation adjustment only corrects temperature (rain/snow split and snow ratio). It doesn't add orographic snowfall. The UI says so in an "About these numbers" note.

## Ten-day outlook

- Forecast days are the mountain's local calendar days: today plus the next nine. **Today counts from now**, so the forecast never includes snow that already fell. "Today so far" (models from the stored forecast, station gain since midnight) sits above the last seven days instead, so no hours get lost. It isn't part of `pastWeek`.
- GEM runs at 00 and 12 UTC and reaches 240 h. Depending on the run, it ends partway through day 10. Day 10 and days 6-10 then rest on GFS and ECMWF, and `agreed` is the lower of the two. The range then says "2 models", and the bar has no "all" layer, because two models would otherwise look more certain than three.
- Between local midnight and the next refresh (normally within about 3 h), the stored forecast ends before the new day 10. Day 10 and days 6-10 are null until then. A missing group total reads "No total", since most of its days still have amounts.
- Group totals (days 1-3, 1-5, 6-10) are per-model totals ranked like any other period, not sums of the daily `agreed` amounts: models often agree on a storm but not its day. The daily amounts may therefore not add up to the total, and "About these numbers" says so.
- There is no single 10-day total. Whenever GEM ends early, it would drop GEM for all ten days and could come out below the 5-day total.
- The list has one control, "3 days / 5 days / 10 days", 5 by default and remembered on the device. It changes what every row shows: a bar and amount per day, plus the total for that span (days 1-5 and 6-10 as two totals in the 10-day view). Sorting and the headline follow it. Rows sort by the span's `agreed` total (10-day view: both groups added, a missing group counts as 0, both missing sorts last). Totals under 1" count as 0 when sorting. Ties go to the 5-day total, then the 10-day one, then the name. All rows share one bar scale, taken from the days shown. It is a square-root scale, so one big storm doesn't flatten everyone else's bars; amounts are printed below. The mountain page has a stake with numbers, so its scale is linear.
- The mountain page always shows ten days, for one elevation at a time. Each elevation's 5-day total is on its button.
- Alerts keep their 24/48/72-hour windows.
- Days 6-10 are far less certain. The UI marks them as such in words, not only by color.

## Past snowfall

- The detail page lists the last seven whole local days with two separate numbers, because neither is enough alone. Stations measure depth, which also settles. Models never measured anything and miss snow that mountains wring out.
- Station gain: depth at the day's end minus its start (local midnight, nearest reading within ±3 h), never below 0. Null if either end is missing. Computed when SNOTEL is fetched and stored with the conditions. Today's gain is stored apart with its date (`gainToday`), and the API drops it once that date is over or when the latest depth reading is over 6 h old (a 3 h refresh interval plus a reading up to 3 h old), because it would miss most of the day. Yesterday's gain is therefore missing from midnight until the next SNOTEL refresh, and `pastWeek` uses the models.
- Model estimate: Open-Meteo `daily=snowfall_sum`, `past_days=7`, each mountain's own timezone, per band and model. Its days start an hour early, since hourly snowfall is stamped at the hour's end. That doesn't matter for an estimate.
- The list shows one 7-day number: the station's if it is within 10 miles and has all seven days, else the models' `agreed` at the summit, marked with ~. An amount under 1" has no ~, because "~<1″" looks like a typo. The API decides (`pastWeek`).
- `GET /mountains` works out past dates once per timezone. Doing it per mountain used most of the CPU limit.

## Refresh jobs (every 10 min each)

- `runForecastRefresh` (`*/10 * * * *`) loads forecasts. `runSnowRefresh` (`3-59/10 * * * *`) loads station conditions and past snowfall. They are separate cron triggers so each gets its own 10 ms of CPU. The app uses 4 of the free plan's 5 triggers.
- Forecasts, conditions and past snowfall are separate queues, each with its own table, so one failure doesn't hold up the others.
- Each queue takes the 3 mountains with the oldest `last_attempt_at` whose data is over 3 h old. At most two Open-Meteo requests (9 locations each) and one SNOTEL request per run. That keeps up with 54 mountains.
- Set `last_attempt_at` before fetching, so a bad mountain or a killed run can't block the queue. A failed fetch keeps the previous data. Retry a failed mountain no sooner than 30 min.
- A station with no reading in 24 h has its conditions cleared. The API hides conditions older than 48 h.
- Workers share outbound IPs, so Open-Meteo may answer 429 because of other tenants. Treat it as a normal failure and log it.
- SNOTEL: `https://wcc.sc.egov.usda.gov/awdbRestApi/services/v1/data`, elements `SNWD,WTEQ,TOBS`, `duration=HOURLY`, 8 days back. Dates are in the station's fixed offset, no DST: UTC-9 in Alaska, UTC-8 everywhere else. The data endpoint doesn't return it. Values can be missing or null; use the latest non-null within 24 h. 24 h/7 d changes compare to the reading nearest that time within ±3 h, else null.
- Depth sensors sometimes report several feet too much for an hour. A depth more than 10" from the median of the five readings before it counts as missing. A real jump that big shows after three readings.

## Alerts job (every 10 min from :05)

- For each follow with a push subscription: amount = `agreed` for the follow's band and window from now. Skip forecasts older than 12 h.
- Send only between 06:00 and 21:59 in the member's timezone. Outside it do nothing and leave state alone, so the alert goes out in the morning if still true.
- No state row and amount >= threshold: send, insert a row.
- State row exists: send an update when amount >= 1.5x `last_amount_in` and at least 12 h have passed. Delete the row when amount < 0.7x threshold, or once `window_hours` have passed since `last_sent_at`.
- Null amount: change nothing.
- Write state only after at least one device returned `sent`. At most 8 sends per run, counted per device, because encryption uses up the CPU limit; the rest wait for the next run, so 50 alerts take about an hour. The cap can't go below 5, the most devices a member can have. Sends go out in groups of 6 with state saved after each group, so a run cut off by the CPU limit repeats at most one group. Each run starts at a random point, so devices that always fail can't starve others.
- Tag `storm-<mountainId>`, URL `/m/<mountainId>`. Body names the agreed amount, band, window and range, e.g. `10" at the summit in the next 48 h (models: 6-14")`.

## Digest job (:15 and :45)

- For members with `digest_enabled` and a push device, from 06:00 to 09:59 local, once per local date (`digest_sends`).
- One text per mountain per forecast refresh, shared by everyone. Members in later timezones get new text if the forecast changed, so it matches the current numbers. `digests` keeps the latest per mountain and local date, with the `fetched_at` of its forecast. Only Gemini text is reused; template text is built from current numbers on every run. Mountains without a forecast from the last 12 h are left out. Texts needed for the run are produced in one Gemini call (Interactions API, `store: false`) with structured JSON output. Without a key, on error, on timeout or for a missing/invalid entry, use the template.
- Send Gemini only mountain names and forecast numbers, never member data. Its text is untrusted: length-capped plain text. Numbers shown elsewhere always come from stored data. The mountain page shows only Gemini text, labeled "AI-written" with the age of its forecast, since template text repeats the page's numbers.
- One push per member covering their followed mountains, snowiest first and at most 5 named, tag `digest`, URL `/`.
- Load only the summit hours it uses, sliced by SQLite, to save CPU: 73 of snow, 24 of temperature and wind. Don't do that in the alerts job: D1 counts every array element as a row read, and alerts run often enough to pass the free plan's 5 million a day.
- Same 8-send cap: 64 devices per timezone each morning. Record a send after at least one device returned `sent`.

## Members and security

- `POST /join` with invite code, name and timezone creates a member. Token: 32 random bytes, stored as SHA-256, sent as cookie `pp_session` (HttpOnly, Secure, SameSite=Lax, 400 days). Secure cookies work on localhost in Chromium.
- Compare the invite code in constant time. At most 10 wrong attempts per hashed IP (IPv6: per /64) per clock hour. If `INVITE_CODE` is unset, joining is closed (503).
- Forecast routes are public. Everything about members needs the cookie.
- Mutating requests require a same-origin `Origin` header, except between loopback addresses, where Vite and the API use different ports. Validate every body with zod.
- Push endpoints are fetched by the server, so allow only https URLs on known push services (FCM, Apple, Mozilla, Microsoft).
- iPhone keeps a home-screen app's storage separate from Safari's, so joining must happen **inside the installed app**. Onboarding order is install, open, enter code. The code must be easy to type.
- One person on two devices is two members. Accepted for now.

## API (all under `/api`)

| Method and path | Auth | Returns |
|---|---|---|
| GET `/config` | - | `AppConfig` |
| GET `/mountains` | - | `MountainSummary[]` |
| GET `/mountains/:id` | - | `MountainDetail`, 404 `not_found` |
| POST `/join` `{inviteCode, displayName, timezone}` | - | 201 `Me`, or 200 with the current member if this device is already in; 403 `bad_code`; 429 `too_many_attempts`; 503 `join_closed` |
| GET `/me` | yes | `Me`, 401 `unauthenticated` |
| PATCH `/me` `{displayName?, timezone?, digestEnabled?}` | yes | `Me` |
| DELETE `/me` | yes | 204, deletes all the member's data and clears the cookie |
| PUT `/me/follows/:mountainId` `{thresholdIn, windowHours, band}` | yes | `Me`. Changing settings clears that alert's state; saving the same settings keeps it. 404 `not_found` |
| DELETE `/me/follows/:mountainId` | yes | `Me` |
| POST `/me/push` `{endpoint, keys:{p256dh, auth}}` | yes | `Me`. An existing endpoint moves to this member. Max 5 devices, then 409 `too_many_devices` |
| DELETE `/me/push` `{endpoint}` | yes | `Me` |
| POST `/me/push/test` `{endpoint}` | yes | 204; 404 `not_found`; 429 `too_many_attempts` within 30 s; 502 `push_failed` |
| GET `/ski-days` | yes | `SkiDay[]`, the member's today to +14 days |
| PUT / DELETE `/ski-days/:mountainId/:date` | yes | `SkiDay` for that mountain and date; 404 `not_found` |

Validation failures are 400 `invalid`. A mutating request from another origin is 403 `bad_origin`. Writes to `/ski-days` accept UTC today -1 to +15, to allow for timezones.

The two mountain routes send `Cache-Control: public, max-age=300`. An answer from the service worker's offline copy carries `x-saved-at`, because its first day counts from then.

## Web app

- Routes: `/` (mountains, followed first, then snowiest), `/m/:id` (detail, follow/alert settings, who's in), `/whos-in`, `/settings` (join, install help, notifications, digest, leave).
- Every number shows its uncertainty: headline is `agreed`, with the low-high range beside it. Detail shows each model.
- On the mountain page, how far the models agree comes right after the 5-day headline it belongs to, before anything about days 6-10.
- Every page checks its data and the sign-in again when the app comes back or the connection returns, so joining or leaving in another tab shows up. A failed check keeps what is on screen.
- The forecast pages wait for the first sign-in check, for 2 seconds at most, so the join box and followed mountains don't push content down later.
- Notifications must be requested from a tap. Handle: unsupported, iOS not installed (show Add to Home Screen steps), denied, granted, no VAPID key.
- On open, re-sync an existing subscription to the server, since browsers rotate them. If a later check fails, a device that was on still shows as on. If notifications are blocked or off on this device, the mountain page and digest card say so, even while the server still has the device.
- Tapping a notification always takes the open window to its page. The service worker can't see which page the app is showing.
- `sw.js` is hand-written: push, notificationclick, and an offline fallback that shows the last-loaded forecast with its age. Network first for navigation and GET `/api/mountains*`, falling back after 5 s, or on a failure or any unusable answer except 404; never cache `/api/me`, `/api/ski-days` or non-GET. Raise its `VERSION` when the shape of a `/mountains` response changes, so old copies can't break the new app.
- Phone first, usable one-handed, light and dark, visible focus that stays on a control while it saves, no meaning by color alone.

## Decisions

| Date | Decision | Why |
|---|---|---|
| 2026-12-29 | PWA, not Home Assistant or a native app | Friends on Android and iPhone install it from a link |
| 2026-12-29 | One Worker with static assets, not Pages | Cron triggers and the API live in one deployment |
| 2026-12-29 | Plain Vite + `wrangler dev`, no Cloudflare Vite plugin | The plugin needs a new config system we don't otherwise need |
| 2026-12-29 | Public snow data only; lift status is a link to the resort | No official free lift API; scrapers break |
| 2026-12-29 | No accounts or email | An invite code is enough for a friend group |
| 2026-12-29 | Separate refresh queues for forecasts and snow stations | One source failing doesn't delay the other |
| 2026-12-29 | Offline copies carry `x-saved-at`; no `generatedAt` in the API | Only offline copies need it, and the service worker knows when it saved them |
| 2026-12-29 | Gemini Interactions API instead of `generateContent` | Google recommends it for new projects and calls the other legacy |
| 2026-12-29 | Saving an unchanged alert keeps its state | Otherwise saving again would repeat the alert |
| 2026-12-29 | End-to-end tests build into `.wrangler/e2e` with their own database and made-up forecasts | They can't touch local data or live services, and results don't change with the weather |
| 2026-12-29 | Show station gains and model estimates side by side for past days | On real days they differed both ways: Snowbird gained 8" where models said 1-4", and Palisades gained 8" where models said 9-12" |
| 2026-12-29 | Ikon flag lives in the mountain catalog | The list changes once a year; check it each season |
| 2026-12-29 | Mt. Baker uses Marten Ridge, not the slightly closer Wells Creek | Wells Creek's depth stayed flat while its snow water rose about 3" |
| 2026-12-29 | Daily outlook with a 3/5/10-day control instead of 24/48/72 h | The old control only changed the headline and order, so it looked broken |
| 2026-12-29 | Two cron triggers for refreshing | Ten days of forecast plus stations in one run would go over the CPU limit |
