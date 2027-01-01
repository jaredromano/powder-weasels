# Powder Weasels design

An installable web app (PWA) for a small group of friends: snowfall forecasts by elevation, measured snowpack, storm alerts, a daily digest and a "who's in" list. Android and iPhone, no app store.

## Architecture

One Cloudflare Worker serves the React app (static assets), the `/api` routes and five cron jobs. Data lives in D1. It must fit the Workers **free plan**: per invocation about 10 ms CPU, 50 external subrequests and 50 D1 queries. Use `DB.batch` and joins, never a query per row.

| Path | Holds |
|---|---|
| `src/shared/types.ts` | API contract. Both sides import it |
| `src/shared/mountains.ts` | Mountain catalog (static data, not in D1) |
| `src/worker/routes/` | HTTP routes, thin |
| `src/worker/jobs/` | Cron jobs: `refresh`, `list`, `alerts`, `digest` |
| `src/worker/lib/` | Upstream clients, stores, push, auth |
| `src/web/` | React app |
| `public/` | `sw.js`, `manifest.webmanifest`, icons |
| `migrations/` | D1 schema |
| `scripts/` | VAPID keys, icons, catalog check |
| `test/` | `worker` and `web` unit tests, `e2e` browser tests |

Web requests never trigger upstream calls; they read what cron stored. Public traffic therefore can't burn API quota.

## Forecast rules

- Source: Open-Meteo `/v1/forecast`, models `gfs_seamless`, `ecmwf_ifs025`, `gem_seamless`, 10 days, hourly `snowfall` (cm), `temperature_2m`, `wind_gusts_10m`, `wind_speed_<level>hPa`, `freezing_level_height` (m, GFS only; null for the others). Multiple comma-separated locations plus a matching `elevation` list return an array in request order. A single location returns an object.
- Hourly snowfall is the sum of the **preceding** hour: a value stamped 06:00 fell 05:00-06:00. Store entry i as the hour starting at `startHour + i*3600`.
- Request `timeformat=unixtime` and `timezone=GMT`, so hours are plain UTC. Group into days using the mountain's IANA timezone (DST days have 23 or 25 hours).
- Request from local midnight yesterday, for the last 24 hours, to the end of the tenth local day (`start_hour`, `end_hour`). `forecast_days=10` would count UTC days and lose part of today. Match values by timestamp, so gaps upstream become nulls.
- Ask for the summit only. Given three elevations, Open-Meteo often answers from two or three grid squares, so base, mid and summit showed different storms. The lower elevations use the summit's snow, warmed by 6.5 °C per km and turned to rain between 32 and 35.6°F (`snowShare`). Against snow measured by hand near 16 resort bases in winter 2025-26 (1,264" in all), this gave 1,129" and the three separate elevations 938", with the same daily error. The summit's square is a better choice than `cell_selection=nearest`: in December-March 2025-26 it gave 69% of the water measured at 34 stations within 10 miles, the nearest square 66% and the base's square 61%.
- Gusts: the stronger of the model's own and, for summits above 5,000 ft, its wind at the height of the summit, between the 850, 700 and 600 hPa levels. Against the Weather Service's daily top gust at 67 US mountains over three days, the middle model came to 92% above 5,000 ft. Wind at 10 m, used before, came to 25%. On the windiest days it is still about a quarter too low
- Convert to inches, °F, mph and feet on ingest, snowfall as described under "Snow depth". Round only for display.
- A model's total for a period is null if any hour in it is missing. A partial total reads as a small storm. Prorate a partial hour at either end.
- `agreed` = second-highest total = the amount at least two sources reach. Null with fewer than two.
- `days` always has ten entries once there is a forecast. A day the stored data no longer covers has null ranges, never 0.
- Jobs and the list route let SQLite extract only the series they need. The alerts job loads `startHour` and `snowIn`.
- The elevation adjustment only corrects temperature (rain/snow split and snow ratio). It doesn't add orographic snowfall. The UI says so in an "About these numbers" note.

## National Weather Service

- A fourth source of snowfall for US mountains, from `api.weather.gov`: `/points/{lat},{lon}` gives the address of the grid forecast, whose `snowfallAmount` holds mm of snow per period, usually 6 h. The address is looked up each time, because offices redraw their grids. Periods are spread evenly over their hours.
- It counts like a model in `low`, `high` and `agreed` for the next 5 days and the 24-72 h windows, if its forecast reaches at least 132 h ahead. Most offices go out 7 days. Those of 18 mountains (Northeast, Pennsylvania, Michigan, one in Ohio) stop at 3, and there it is left out entirely: otherwise one day could show more than the 5-day total, and the 72 h amount would change during the day as its fixed end came closer.
- For days 6-10, the last 24 h and "today so far", only the models count (`modelsOnly`), for the same reason. Without it, `byModel.nws` is missing and everything works as with three models.
- With four sources, `agreed` is still the second-highest, so adding this one can only raise it or leave it. On 2026-12-31 it raised the 5-day total by 0-17% at the snowiest mountains. The models alone came out low (see "Snow depth").
- The forecast is for one grid cell of about 2.5 km, with its own elevation. Elevations more than 1,500 ft below it leave it out (the base at 26 of the 49 mountains where it counts, no mid or summit), because rain can fall there while it snows above.
- Its forecasters start from the same models, so it isn't independent. Its amounts are already inches of snow, so `snowInches` doesn't apply.
- The answer is about 200 KB. Reading it in the forecast run raised that run from 7 to 11 ms of CPU, so a run of its own stores it in `nws_snow` (`runNwsRefresh`) and the forecast run only adds it. If a request fails twice, the stored forecast is used while it still reaches 132 h ahead (about a day and a half). Otherwise a short outage would make a storm seem to shrink and then alert people again.
- `byModel.nws` was added without a new API version. An app left open from the release before counts four sources as two in one sentence until it reloads.
- The service wants a User-Agent. Ours is generic and has no contact address.

## Snow depth

- Open-Meteo's `snowfall` is the model's frozen water times a flat 7, for every model and temperature. `snowInches` uses its own ratio: 13.5 at 17°F or colder and 0.28 less per °F above, times `(inches of water that local day / 0.5) ^ -0.2` (at most 1.3), because deep new snow packs down. Never below 5.
- Fitted to snow and melted water measured by hand at NOAA observer stations within 15 km of the western mountains, winters 2016-2022 (ACIS, `data.rcc-acis.org`), and tested on 2022-2026. Days with a mean of 34°F or more were left out, and so was Oregon, whose one station has much wetter snow. Given the observers' own water, it gets the later winters' total snow within 1% (7:1 got 62%).
- Pooled over all winters it stays within about 6% for light and heavy days and for broad temperature groups. It is about 15% too deep at 31-34°F, and single stations range from 20% too low (Steamboat) to 29% too high (Pineview Dam). Without the daily amount, days with over 1.5" of water came out a third too deep.
- Mountains west of 121°W or east of 100°W get 85%. That comes from all-snow days (high under 32°F), where the formula was 13% too high in the Cascades, Midwest and Mid-Atlantic and 21% in the Northeast (32% with Mount Washington). With the 85%, near-freezing and very wet storms there still come out too deep, and so do high Northeast summits (12-24%) and Mt. Hood (22%).
- SNOTEL depth gain can't be used for the fit. It showed only 6-8" per inch of water because the snowpack settles under new snow.
- With the archived forecasts for winter 2025-26 at 24 stations, the shown amounts rise from 45% to 77% of the season's measured snow. On days with measured snow it is 64%, and five-day periods with 15" or more reach about half. The rest is mostly water the models miss, which this doesn't touch.
- Some places were over-forecast that winter: Government Camp near Mt. Hood 2.0 times (1.65 before) and Fraser near Winter Park 1.8 times (0.9 before).
- Forecasts use each model's hourly summit temperature plus 6.5 °C per km for mid and base, so no extra data is requested. Past days work the same way. A missing temperature counts as 28°F.

## Ten-day outlook

- Forecast days are the mountain's local calendar days: today plus the next nine. **Today counts from now**, so the forecast never includes snow that already fell. "Today so far" (models from the stored forecast, station gain since midnight) sits above the past ten days on the mountain page instead, so no hours get lost. It isn't part of `recent.groups`.
- GEM runs at 00 and 12 UTC and reaches 240 h. Depending on the run, it ends partway through day 10. Day 10 and days 6-10 then rest on GFS and ECMWF, and `agreed` is the lower of the two. The range then says "2 sources", and the bar has no "all" layer, because two models would otherwise look more certain than three.
- Between local midnight and the next refresh (normally within about 3 h), the stored forecast ends before the new day 10. Day 10 and days 6-10 are null until then. A missing group total reads "No total", since most of its days still have amounts.
- Group totals (days 1-5, 6-10) are per-model totals ranked like any other period, not sums of the daily `agreed` amounts: models often agree on a storm but not its day. The daily amounts may therefore not add up to the total, and "About these numbers" says so.
- There is no single 10-day total. Whenever GEM ends early, it would drop GEM for all ten days and could come out below the 5-day total.
- The list is one timeline per mountain: previous 6-10 days, previous 5 days, last 24 h, next 5 days, days 6-10. On phones the last 24 h sits in the center with five days on either side; the rest is a pan away. All rows are in one sideways scroller, so they stay lined up, and each row names its columns. The app remembers how far you panned until it is closed. From 40rem wide everything fits without panning.
- Rows sort by the next 5 days' `agreed` total, then days 6-10, then the name. Totals under 1" count as 0 when sorting, and no data sorts last.
- Past and future bars of every row share one scale. It is a square-root scale, so one big storm doesn't flatten everyone else's bars; amounts are printed below. The mountain page has a stake with numbers, so its scale is linear.
- The mountain page always shows ten days, for one elevation at a time. Each elevation's 5-day total is on its button.
- Alerts keep their 24/48/72-hour windows.
- Days 6-10 are far less certain. The UI marks them as such in words, not only by color.

## Past snowfall

- The detail page lists the last ten whole local days with the models' `agreed` at base, mid and summit, plus the station's gain, because neither source is enough alone. Totals add up each model first, as in the list. Stations measure depth, which also settles. Models never measured anything and miss snow that mountains wring out.
- Station gain: depth at the day's end minus its start (local midnight, nearest reading within ±3 h), never below 0. Null if either end is missing. Computed when SNOTEL is fetched and stored with the conditions. Today's gain is stored apart with its date (`gainToday`), and the API drops it once that date is over or when the latest depth reading is over 6 h old (a 3 h refresh interval plus a reading up to 3 h old), because it would miss most of the day. Yesterday's gain is therefore missing from midnight until the next SNOTEL refresh, and the list uses the models for the previous 5 days.
- Model estimate: the same hourly snowfall and temperature for the last ten local days and today, added up from midnight to midnight, per band and model (`fetchHistory`). Don't use `daily=snowfall_sum`: ECMWF's days start 4-5 hours early, which credits evening snow to the next day.
- The list needs one number per period (`recent`), and the API picks its source. Previous 5 and 6-10 days: the station's gains if it is within 10 miles and has all five days, else the models' `agreed` at the summit. Last 24 h: the station's 24 h depth change, never below 0, if its reading is under 6 h old, else the models' last 24 hours from the stored forecast. The page says "measured" or "estimated".
- A station that shows under 1" while every available model shows at least 6" doesn't count for that day or for the last 24 h, and the mountain page gives no measured total for those five days. On 2026-12-30 Palisades' station lost 10" during a storm that left 13-21" at its neighbors, probably from wind or a sensor fault.
- The previous 5 days are whole days, so yesterday overlaps the last 24 h.
- The list works out past dates once per timezone. Doing it per mountain used most of the CPU limit.

## Refresh jobs (every 2 min each)

- `runForecastRefresh` (`*/2 * * * *`) loads forecasts. `1-59/2 * * * *` takes turns: `runSnowRefresh` loads station conditions and past snowfall, and two minutes later `runNwsRefresh` loads the Weather Service. Separate runs each get their own 10 ms of CPU. The app uses all 5 of the free plan's triggers.
- Forecasts, conditions and past snowfall are separate queues, each with its own table, so one failure doesn't hold up the others.
- Each queue takes the mountain with the oldest `last_attempt_at` whose data is old enough: 3 h for forecasts and stations, 5 h for the Weather Service, 6 h for past snowfall. One mountain per run, because three went over the CPU limit. A forecast run has 720 turns a day and the other three queues 360 each, which is enough for 90 mountains, 45 of them with a station and 75 in the US.
- Set `last_attempt_at` before fetching, so a bad mountain or a killed run can't block the queue. A failed fetch keeps the previous data. Retry a failed mountain no sooner than 30 min.
- A station with no reading in 24 h has its conditions cleared. The API hides conditions older than 48 h.
- Workers share outbound IPs, so Open-Meteo may answer 429 because of other tenants. Treat it as a normal failure and log it.
- SNOTEL: `https://wcc.sc.egov.usda.gov/awdbRestApi/services/v1/data`, `duration=HOURLY`: `SNWD` for 12 days, `WTEQ,TOBS` for 2. Dates are in the station's fixed offset, no DST: UTC-9 in Alaska, UTC-8 everywhere else. The data endpoint doesn't return it. Values can be missing or null; use the latest non-null within 24 h. 24 h/7 d changes compare to the reading nearest that time within ±3 h, else null.
- Depth sensors sometimes report several feet too much for an hour. A depth more than 10" from the median of the five readings before it counts as missing. A real jump that big shows after three readings.

## List job (every minute)

- `runList` works out an eighth of the mountain list each minute and saves each mountain's finished JSON in `list_rows`. `GET /v2/mountains` only joins those texts, because working out the whole list on request went over the CPU limit.
- A row expires at the mountain's next midnight, or after 20 min if the job stops. The route works out missing rows itself with the same code, so the list is right on the first visit after a deploy and just after midnight.
- Rows carry `LIST_VERSION`. Raise it when the list's shape changes, so rows from the previous release aren't served.

## Alerts job (every 10 min from :05)

- For each follow with a push subscription: amount = `agreed` for the follow's band and window from now. Skip forecasts older than 12 h.
- Send only between 06:00 and 21:59 in the member's timezone. Outside it do nothing and leave state alone, so the alert goes out in the morning if still true.
- No state row and amount >= threshold: send, insert a row.
- State row exists: send an update when amount >= 1.5x `last_amount_in` and at least 12 h have passed. Delete the row when amount < 0.7x threshold, or once `window_hours` have passed since `last_sent_at`.
- Null amount: change nothing.
- Write state only after at least one device returned `sent`. At most 8 sends per run, counted per device, because encryption uses up the CPU limit; the rest wait for the next run, so 50 alerts take about an hour. The cap can't go below 5, the most devices a member can have. Sends go out in groups of 6 with state saved after each group, so a run cut off by the CPU limit repeats at most one group. Each run starts at a random point, so devices that always fail can't starve others.
- Tag `storm-<mountainId>`, URL `/m/<mountainId>`. Body names the agreed amount, band, window and range, e.g. `10" at the summit in the next 48 h (range 6-14")`.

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
- A member who enters `ADMIN_CODE` becomes an admin on that device and can list and remove members. `members.admin_hash` is an HMAC of the member's id keyed with the code, so changing or clearing the code ends all admin access. Wrong codes count toward the same limit as invite codes, separately. If `ADMIN_CODE` is unset, nobody is an admin (503).

## API (all under `/api`)

| Method and path | Auth | Returns |
|---|---|---|
| GET `/config` | - | `AppConfig` |
| GET `/v2/mountains` | - | `MountainSummary[]` |
| GET `/v2/mountains/:id` | - | `MountainDetail`, 404 `not_found` |
| POST `/join` `{inviteCode, displayName, timezone}` | - | 201 `Me`, or 200 with the current member if this device is already in; 403 `bad_code`; 429 `too_many_attempts`; 503 `join_closed` |
| GET `/me` | yes | `Me`, 401 `unauthenticated` |
| PATCH `/me` `{displayName?, timezone?, digestEnabled?}` | yes | `Me` |
| DELETE `/me` | yes | 204, deletes all the member's data and clears the cookie |
| PUT `/me/follows/:mountainId` `{thresholdIn, windowHours, band}` | yes | `Me`. Changing settings clears that alert's state; saving the same settings keeps it. 404 `not_found` |
| DELETE `/me/follows/:mountainId` | yes | `Me` |
| POST `/me/push` `{endpoint, keys:{p256dh, auth}}` | yes | `Me`. An existing endpoint moves to this member. Max 5 devices, then 409 `too_many_devices` |
| DELETE `/me/push` `{endpoint}` | yes | `Me` |
| POST `/me/push/test` `{endpoint}` | yes | 204; 404 `not_found`; 429 `too_many_attempts` within 30 s; 502 `push_failed` |
| POST `/admin` `{adminCode}` | yes | `Me` with `admin: true`; 403 `bad_code`; 429 `too_many_attempts`; 503 `admin_closed` |
| GET `/admin/members` | admin | `MemberInfo[]`; 403 `not_admin` |
| DELETE `/admin/members/:id` | admin | 204, deletes all of that member's data, also when they are already gone; 400 `invalid` for yourself |
| GET `/ski-days` | yes | `SkiDay[]`, the member's today to +14 days |
| PUT / DELETE `/ski-days/:mountainId/:date` | yes | `SkiDay` for that mountain and date; 404 `not_found` |

Validation failures are 400 `invalid`. A mutating request from another origin is 403 `bad_origin`. Writes to `/ski-days` accept UTC today -1 to +15, to allow for timezones.

The mountain page's route sends `Cache-Control: public, max-age=300`. The list sends `max-age=60`, since its rows can already be 4 minutes old. An answer from the service worker's offline copy carries `x-saved-at`, because its first day counts from then.

## Web app

- Routes: `/` (favorites or all mountains, snowiest first; in All, followed ones lead), `/m/:id` (detail, follow/alert settings, who's in), `/whos-in`, `/settings` (join, name, install help, notifications, digest, leave), `/settings/members` (admin code, remove members).
- Every forecast number shows its uncertainty: headline is `agreed`, with the low-high range beside it. Detail shows each model.
- On the mountain page, how far the models agree comes right after the 5-day headline it belongs to, before anything about days 6-10.
- Every page checks its data and the sign-in again when the app comes back or the connection returns, so joining or leaving in another tab shows up. A failed check keeps what is on screen.
- The forecast pages wait for the first sign-in check, for 2 seconds at most, so the join box and followed mountains don't push content down later.
- Notifications must be requested from a tap. Handle: unsupported, iOS not installed (show Add to Home Screen steps), denied, granted, no VAPID key.
- On open, re-sync an existing subscription to the server, since browsers rotate them. If a later check fails, a device that was on still shows as on. If notifications are blocked or off on this device, the mountain page and digest card say so, even while the server still has the device.
- Tapping a notification always takes the open window to its page. The service worker can't see which page the app is showing.
- Forecast paths carry a version, raised whenever the answer's shape changes. Browsers and older service workers can hold the previous answer, and an app left open keeps its old code; with a new path neither gets data it can't read.
- `sw.js` is hand-written: push, notificationclick, and an offline fallback that shows the last-loaded forecast with its age. Network first for navigation and GET `/api/v*/mountains*`, falling back after 5 s, or on a failure or any unusable answer except 404; never cache `/api/me`, `/api/ski-days` or non-GET. Raise its `VERSION` to drop everything older workers cached.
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
| 2026-12-29 | Ikon and Epic flags live in the mountain catalog | The lists change once a year; check them each season |
| 2026-12-29 | Mt. Baker uses Marten Ridge, not the slightly closer Wells Creek | Wells Creek's depth stayed flat while its snow water rose about 3" |
| 2026-12-29 | Daily outlook with a 3/5/10-day control instead of 24/48/72 h | The old control only changed the headline and order, so it looked broken |
| 2026-12-29 | Two cron triggers for refreshing | Ten days of forecast plus stations in one run would go over the CPU limit |
| 2026-12-30 | One pannable timeline instead of the 3/5/10-day control | Friends want recent and coming snow side by side, as on OpenSnow |
| 2026-12-30 | "Base depth" for the station's depth | It is the term skiers use. The mountain page names the station, since it isn't the resort's own number |
| 2026-12-30 | Favorites are saved on the device, apart from follows | They need no invite code. A follow means "alert me"; a favorite means "show me". In Favorites the pass and region filters don't apply, and an unstarred mountain stays until the view changes, so a wrong tap is easy to undo |
| 2026-12-30 | Past days show base, mid and summit instead of a range | A range on snow that already fell confused people. The station's reading stays, because the list uses it |
| 2026-12-30 | The list is worked out by a job, not on request | On the live site it took 12 ms of CPU, up to 22. Joining saved text takes a fraction |
| 2026-12-31 | Admins enter a separate code, stored per device | The first member can't be the admin for good: reinstalling the app on an iPhone makes a new member |
| 2026-12-31 | GitHub checks the live site, not a job in the Worker | It also notices when Cloudflare or the jobs are down, and all five free timed jobs are taken |
| 2026-12-31 | No headline above the list | It named only the top mountain, which the list already shows first |
