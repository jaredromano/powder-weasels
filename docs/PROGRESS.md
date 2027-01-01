# Progress

Status: `todo`, `doing`, `built` (tests pass), `reviewed` (independent review done and findings fixed).

| # | Piece | Files | Status |
|---|---|---|---|
| 0 | Scaffold, schema, API contract | root, `src/shared/types.ts`, `migrations/` | reviewed |
| 1 | Mountain catalog | `src/shared/mountains.ts`, `scripts/verify-mountains.mjs` | reviewed |
| 2 | Forecast and snowpack | `jobs/refresh`, `routes/forecast`, `lib/forecast-store`, clients | reviewed |
| 3 | Push, alerts, digest | `lib/push`, `jobs/alerts`, `jobs/digest` | reviewed |
| 4 | Members, follows, who's in | `routes/members`, `routes/ski-days`, `lib/auth` | reviewed |
| 5 | Web: forecast pages, look and feel | `src/web` | reviewed |
| 6 | Web: join, notifications, who's in, offline | `src/web`, `public` | reviewed |
| 7 | End-to-end tests, setup and deploy docs | `test/e2e`, `README.md`, `docs/DEPLOY.md` | reviewed |
| 8 | Independent review and fixes | all | reviewed |
| 9 | Past 7 days of snowfall, Ikon filter | `lib/snow-history`, `lib/snotel`, `ListPage`, `DayTables` | reviewed |
| 10 | Ten-day daily outlook, 3/5/10-day control, today so far | `routes/forecast`, `jobs/refresh`, `ListPage`, `detail/` | reviewed |
| 11 | Timeline with ten past days and the last 24 h, skier wording | `ListPage`, `components/timeline`, `lib/snow-history`, clients | reviewed |
| 12 | Favorites; past days by elevation | `lib/favorites`, `ListPage`, `detail/DayTables` | reviewed |
| 13 | List prepared every minute, one mountain per refresh | `jobs/list`, `jobs/refresh`, `routes/forecast`, `0003_list_rows` | reviewed |
| 14 | Deploy automatically on a push to `main` | `.github/workflows/deploy.yml`, `docs/DEPLOY.md` | reviewed |
| 15 | 36 more Epic Pass mountains, pass and region filters, refresh every 2 min | `mountains.ts`, `lib/filters`, `ListPage`, `jobs/` | live |
| 16 | Weasel icon, no list headline, taps on bars open the mountain | `icon.svg`, `make-icons.mjs`, `Shell`, `ListPage` | live |
| 17 | Remove members, change your name, live-site check | `routes/admin`, `MembersPage`, `SettingsPage`, `check-live` | live |
| 18 | Snow depth from temperature and daily water instead of a flat 7:1 | `snow-depth.ts`, `open-meteo.ts`, `snow-history.ts`, `0005_snow_depth_scale.sql` | live |
| 19 | National Weather Service as a fourth source | `lib/nws.ts`, `forecast-store.ts`, `refresh.ts`, outlook and daily tables | live |
| 20 | Gusts at summit height, one grid square per mountain, past snow by local day, Weather Service in its own run, stricter live check | `open-meteo.ts`, `snow-history.ts`, `refresh.ts`, `0006_nws_snow.sql`, `live-problems.mjs` | tested |

## Needs you

- Optional Gemini API key
- Test on a real iPhone

## Live since 2026-12-30

- https://powder-weasels.roma-apps.workers.dev, on the free plan, with its D1 database, five timed jobs and secrets.
- Joining and a test notification worked on a real phone.
- The first forecast runs used 11-22 ms of CPU, over the 10 ms limit, but all finished. With the list job and 74 mountains (2026-12-31, 40 min), median and max: list 2 and 6 ms, forecasts 6 and 8, snow 5 and 13, list job 7 and 15 (over 10 in 8 of 39 runs). Nothing failed. If list jobs start failing, raise `PARTS`.

## Verified on 2026-12-29

- Type checks, unit tests, end-to-end tests and the production build pass.
- With live data, all 38 mountains got a ten-day forecast and all 35 with a station got a depth reading, through the two separate refresh jobs.
- The catalog covers every Colorado mountain on the 2026-27 Ikon Pass: Arapahoe Basin, Copper, Eldora, Steamboat, Winter Park and Aspen Snowmass's four.
- Snowbird and Palisades Tahoe: ten daily summit amounts and three group totals, per model, matched direct Open-Meteo requests within 0.01".
- A real storm alert and digest reached desktop Chrome through Google's push service. Running each job again sent nothing.

## UI check on 2026-12-29

Went through every page on phone, tablet and desktop sizes, light and dark. Fixed:

- Mountain page: "All three models agree" now follows the 5-day headline, not the days 6-10 sentence.
- Joining or leaving in another tab shows up on return, and joining again on the same device keeps the member.
- Blocking notifications later now shows a warning on the mountain page and digest card.
- Warnings about a failed refresh clear when the connection returns.
- The list keeps its place when the number of days changes, and pages move less while opening.
- Enlarged pages and text up to 200% fit phones, and "10 days" stays on one line on tablets.
- The alert's − and + count from the typed number, and small past amounts read "<1″" instead of "~<1″".

## Known limits and follow-ups

Not tested yet:

- Alert and digest runs that send to 8 devices are the likeliest to go over: 17 and 11-13 ms in the same test. Most of that is encryption, which Node may overstate. Look for "exceeded CPU" after deploying; `docs/DEPLOY.md` says what to lower.
- iPhone install, permission and delivery need a real phone; the steps come from published descriptions.
- Gemini text has only been tested against fake responses.
- Screen readers and high-contrast mode are untested.
- The Steamboat and Crystal report links block automated checks; open them once by hand.

Known limits:

- Snow amounts are still too high near Mt. Hood and on high Northeast summits, and were near Winter Park in 2025-26. Big storms are often too low because the models miss water. Numbers are in `docs/DESIGN.md`, "Snow depth".
- In the Northeast, Pennsylvania, Michigan and part of Ohio the Weather Service looks only 3 days ahead, so amounts there rest on the models alone, as in Canada.
- Elevation changes only rain or snow and snow density, so favored summits can get more than shown.
- Several snow stations are a poor match: Whitefish's is 19 mi away, Buttermilk's 17 mi, Snowbasin's 14 mi, Aspen Mountain's 12 mi, and Sun Valley's sits near the base.
- Mammoth, Canada and everything east of Colorado have no snow station, so past snow there is an estimate.
- From a mountain's midnight until its next refresh, up to about 3 h, day 10 and the days 6-10 total have no data. Its previous 5 days come from the models, because yesterday's station gain isn't in yet.
- Day 10 often rests on two models, because GEM can end before that day is over. The range then says "2 sources".
- Bars in the list share one square-root scale: twice the height means four times the snow.
- Past snowfall is approximate: station gains miss snow that settled the same day, and models miss some mountain snow. Totals can differ by 2-3 times.
- Snow depth can lag about three readings after a real jump of more than 10" in one reading, because such jumps are treated as sensor errors. An error lasting longer than that still shows.
- Until a mountain's first refresh after the timeline update, up to about 3 h, its last 24 h and previous 6-10 days can be blank, and a faulty station's 0" isn't caught.
- In the first hour after midnight on the day after clocks go forward, the last 24 h can have no estimate.
- An app left open across an update keeps its old code. If the forecast path changed, it shows "Couldn't refresh" until it is reopened.
- The Ikon and Epic lists are for 2026-27 and need a check each season. Epic's partners in Europe and Japan are left out.
- British Columbia and Alberta stopped changing their clocks, so days there can start an hour off until Cloudflare's timezone data catches up.
- For the first visit after midnight the list is partly worked out on request, which takes more CPU with 74 mountains.
- One person on two devices counts as two members.
- Members rejoin as a new person after 400 days, because the sign-in isn't renewed.
- An admin can't remove another admin's code from one device only; changing the code ends it for all.
- The live-site check doesn't cover alerts and digests, and GitHub pauses it after 60 days without a commit.
- For up to 5 minutes, an offline forecast can come from the browser's own cache without a "saved" notice.
- Keyboard focus is lost when a save removes the control that was used: joining, turning notifications on or off, and leaving a ski day nobody else is in.
- If the first check after opening the app fails, a device with notifications on says it isn't set up until "Try again" or the next return to the app. Alerts still arrive.
- Alerts and digests go to 8 devices per run. In a big storm, 50 alerts take about an hour. Digests reach at most 64 devices per timezone each morning.
- An app left open keeps its old code until it is reopened.
- If the first sign-in check takes over 2 seconds, the pages still move down a little when it finishes. The mountain page also moves when it finds that notifications on this device were blocked since last time.

Ideas:

- Eldora publishes its official snow report as plain text (`https://api.eldora.com/api/v1/dor/agent-friendly/snow-reports`): base depth and 24 h to season totals. It could sit beside the station reading.
