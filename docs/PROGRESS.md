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

## Needs you

- Cloudflare account, deployment and invite code: follow `docs/DEPLOY.md`
- Optional Gemini API key
- Test on a real iPhone and Android phone

## Verified on 2026-12-29

- Type checks, unit tests, end-to-end tests and the production build pass.
- With live data, all 38 mountains got a forecast and all 35 with a station got a depth reading.
- The catalog covers every Colorado mountain on the 2026-27 Ikon Pass: Arapahoe Basin, Copper, Eldora, Steamboat, Winter Park and Aspen Snowmass's four.
- Mammoth and Jackson Hole totals matched direct Open-Meteo requests within 0.03".
- A real storm alert and digest reached desktop Chrome through Google's push service. Running each job again sent nothing.

## Known limits and follow-ups

Not tested yet:

- Nothing has been deployed: remote migrations, real cron triggers and free-plan CPU time are unproven.
- `GET /mountains` CPU time was only measured locally. Check it after deploying too.
- Alert and digest runs are close to the 10 ms CPU limit: about 8-10 ms for 8 sends on a first run (local estimate), sometimes 11-12 ms. Check after deploying.
- iPhone and Android install, permission and delivery need real phones; iPhone steps come from published descriptions.
- Gemini text has only been tested against fake responses.
- Screen readers and high-contrast mode are untested.
- The Steamboat and Crystal report links block automated checks; open them once by hand.

Known limits:

- Elevation changes only rain or snow and snow density, so favored summits can get more than shown.
- Several snow stations are a poor match: Whitefish's is 19 mi away, Buttermilk's 17 mi, Snowbasin's 14 mi, Aspen Mountain's 12 mi, and Sun Valley's sits near the base.
- Mammoth, Stowe and Whistler have no snow station.
- Past snowfall is approximate: station gains miss snow that settled the same day, and models miss some mountain snow. Totals can differ by 2-3 times.
- Snow depth can lag about three readings after a real jump of more than 10" in one reading, because such jumps are treated as sensor errors. An error lasting longer than that still shows.
- The Ikon list is for 2026-27 and needs a check each season.
- One person on two devices counts as two members.
- Members rejoin as a new person after 400 days, because the sign-in isn't renewed.
- A display name can't be changed in the app, though the API supports it.
- There is no admin page: removing a member takes a database command.
- For up to 5 minutes, an offline forecast can come from the browser's own cache without a "saved" notice.
- Keyboard focus is lost when a save removes the control that was used: joining, turning notifications on or off, and leaving a ski day nobody else is in.
- If the first check after opening the app fails, a device with notifications on says it isn't set up until "Try again" or the next return to the app. Alerts still arrive.
- Alerts and digests go to 8 devices per run. In a big storm, 50 alerts take about an hour. Digests reach at most 64 devices per timezone each morning.
- An app left open keeps its old code until it is reopened.

Ideas:

- Eldora publishes its official snow report as plain text (`https://api.eldora.com/api/v1/dor/agent-friendly/snow-reports`): base depth and 24 h to season totals. It could sit beside the station reading.
