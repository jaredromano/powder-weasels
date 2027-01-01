# Powder Weasels

A private snow app for a group of friends. It installs from a link on Android and iPhone, with no app store.

- Snowfall for each of the next ten days at the base, middle and summit of 74 mountains, from three weather models and, in most of the US, the National Weather Service
- Snowfall over the last 24 hours and the previous ten days, measured at snow stations or estimated by the models
- Favorites, picked with a star, and filters for the Ikon and Epic passes and for the state or province
- Base depth from the nearest SNOTEL station
- Storm alerts at the amount each person picks
- An optional morning digest
- A shared "who's in" list of ski days

It runs on Cloudflare's free plan: one Worker, one D1 database and five timed jobs.

| To | Read |
|---|---|
| Put it online and invite friends | [docs/DEPLOY.md](docs/DEPLOY.md) |
| Understand how it works | [docs/DESIGN.md](docs/DESIGN.md) |
| See what is done and what is left | [docs/PROGRESS.md](docs/PROGRESS.md) |

## Run it on your computer

You need Node.js 22.19 or later. In PowerShell, from this folder:

```powershell
npm install
node scripts/generate-vapid.mjs
```

The second command creates `.dev.vars` with notification keys, unless they are already there. Open that file and set `INVITE_CODE` to anything and `VAPID_SUBJECT` to `https://example.com`. Git ignores the file. Then:

```powershell
npm run db:migrate:local
npm run build
npm run dev:api
```

Open http://localhost:8787. There are no forecasts yet, because timed jobs don't run by themselves locally. Start them from a second PowerShell window. The first line loads forecasts and the second loads snow stations and past snowfall in minutes 1, 5, 9 and so on, and the Weather Service in the others, one mountain at a time. Repeat both for more:

```powershell
curl.exe "http://localhost:8787/cdn-cgi/local/scheduled?cron=*/2+*+*+*+*"
curl.exe "http://localhost:8787/cdn-cgi/local/scheduled?cron=1-59/2+*+*+*+*"
curl.exe "http://localhost:8787/cdn-cgi/local/scheduled?cron=5,15,25,35,45,55+*+*+*+*"
curl.exe "http://localhost:8787/cdn-cgi/local/scheduled?cron=15,45+*+*+*+*"
```

The third line runs storm alerts and the fourth runs the digest. Alerts only go out from 6 am to 10 pm and digests from 6 to 10 am, in the member's timezone.

To work on the web app with live reload, keep `npm run dev:api` running, run `npm run dev` in another window and open http://localhost:5173.

## Test it

| Command | Checks |
|---|---|
| `npm run typecheck` | Types in the web app, Worker and tests |
| `npm test` | Worker and web unit tests |
| `npm run test:e2e` | The whole app in your installed Chrome, with its own server, database and made-up forecasts. About 20 seconds |
| `node scripts/verify-mountains.mjs` | The mountain list against live elevation, snow station and resort sites |

## Add a mountain

Add it to `src/shared/mountains.ts`, run the verify script, then deploy. It loads within a few refreshes. The refresh jobs can keep about 90 mountains current.

## Data

Forecasts come from [Open-Meteo](https://open-meteo.com/) (CC BY 4.0, free for non-commercial use). Snow depth comes from [USDA NRCS SNOTEL](https://nwcc-apps.sc.egov.usda.gov/). Forecasts can be wrong: check the resort's own report before you drive.
