# Put Powder Weasels online

Allow about 30 minutes the first time. Everything here fits Cloudflare's free plan.

Type the commands in PowerShell, in this project's folder. If PowerShell says that running scripts is disabled, type `npx.cmd` instead of `npx` and `npm.cmd` instead of `npm`. You can ignore Wrangler's suggestion to switch to `cf`; this guide uses Wrangler, which is already part of the project.

## First time

### 1. Get ready

Create a free account at https://dash.cloudflare.com/sign-up and confirm your email address. Install Node.js 22.19 or later from https://nodejs.org. Then, in the project folder:

```powershell
npm install
npx wrangler login
npx wrangler whoami
```

`login` opens your browser to approve access. `whoami` should then show your account.

### 2. Create the database

```powershell
npx wrangler d1 create powder-weasels
```

If it offers to update the configuration file, say no. Copy the `database_id` it prints, then open the file:

```powershell
notepad wrangler.jsonc
```

Replace the `database_id` value with your id, keep the quotation marks, and save. Then create the tables, answering yes when asked:

```powershell
npm run db:migrate:remote
```

If you also run the app on your computer, run `npm run db:migrate:local` again after changing the id. Local data starts empty.

### 3. Deploy

```powershell
npm run deploy
```

The first time, Cloudflare may ask you to choose a `workers.dev` name. It becomes part of the address your friends see. At the end you get that address, such as `https://powder-weasels.YOUR-NAME.workers.dev`. Settle on it now, because changing it later means everyone has to install and join again.

Nobody can join until the next step is done.

### 4. Add the secrets

Make a pair of notification keys:

```powershell
node scripts/generate-vapid.mjs --print
```

Run each command below and paste or type the value when it asks. The value stays hidden as you paste it. Don't include the `NAME=` part.

| Command | Value |
|---|---|
| `npx wrangler secret put VAPID_PUBLIC_KEY` | The public key you just printed |
| `npx wrangler secret put VAPID_PRIVATE_KEY` | The private key you just printed |
| `npx wrangler secret put VAPID_SUBJECT` | Your app's full address, starting with `https://`. Push services see it as the contact |
| `npx wrangler secret put INVITE_CODE` | A code that is easy to type on a phone but hard to guess, such as three unrelated words with dashes. Capitals count |
| `npx wrangler secret put ADMIN_CODE` | A different, harder code that only you know. It opens the member list, where people can be removed |
| `npx wrangler secret put GEMINI_API_KEY` | Optional: a key from https://aistudio.google.com/apikey. Without it the digest uses a plain sentence |

`VAPID_SUBJECT` must start with `https://` or `mailto:` and have no spaces or angle brackets. Otherwise every notification fails.

The public and private key belong together, so always replace both at once. After a change, each phone reconnects the next time its owner opens the app.

Check that the names are there. The values are never shown:

```powershell
npx wrangler secret list
```

Secrets take effect right away. You don't need to deploy again.

### 5. Check it

Timed jobs can take up to 15 minutes to start after the first deploy. Then one mountain loads every 2 minutes, so the full list takes about two and a half hours. To count the mountains with a forecast:

```powershell
npx wrangler d1 execute DB --remote --command "SELECT COUNT(*) AS loaded FROM forecasts WHERE data_json IS NOT NULL"
```

To see each run, open the [Cloudflare dashboard](https://dash.cloudflare.com), go to **Workers & Pages**, pick **powder-weasels**, then **Settings**. Under **Trigger Events**, choose **View events**. The five jobs are:

| Schedule | Job |
|---|---|
| `*/2 * * * *` | Loads forecasts |
| `1-59/2 * * * *` | Loads snow stations and past snowfall |
| `* * * * *` | Prepares the mountain list |
| `5,15,25,35,45,55 * * * *` | Sends storm alerts |
| `15,45 * * * *` | Sends the morning digest |

Errors the app handles, such as a failed forecast request, don't show there as failed runs. Find those under **Observability**. To watch live instead, run this and press Ctrl+C to stop:

```powershell
npx wrangler tail powder-weasels
```

Before inviting anyone, join on your own phone, turn on notifications and tap **Send a test**.

## Invite friends

Replace the address and code, then send the version that fits their phone.

**Android**

> Snow forecasts and who's skiing when: https://YOUR-ADDRESS
> 1. Open the link in Chrome.
> 2. Tap Settings, enter the code YOUR-CODE and your name, and tap Join.
> 3. Tap Install Powder Weasels, or use Chrome's menu and Add to Home screen.
> 4. Turn on notifications in Settings, then open a mountain and tap Follow.

**iPhone** (iOS 16.4 or later)

> Snow forecasts and who's skiing when: https://YOUR-ADDRESS
> 1. Open the link in Safari, tap Share, then Add to Home Screen.
> 2. Open Powder Weasels from your home screen, not from Safari.
> 3. Tap Settings, enter the code YOUR-CODE and your name, and tap Join.
> 4. Turn on notifications there, then open a mountain and tap Follow.

On an iPhone, the order matters. The home screen app doesn't share a sign-in with Safari, and only the app gets notifications.

## Look after it

### Change the invite code

```powershell
npx wrangler secret put INVITE_CODE
```

People who already joined stay in.

### Remove someone

In the app, open **Settings**, then **Manage members**, enter the admin code once and tap **Remove**. This also deletes their alerts, devices and ski days, and can't be undone.

Change the invite code too, or they can join again.

Each device has to enter the admin code once. To end admin access everywhere, set a new code:

```powershell
npx wrangler secret put ADMIN_CODE
```

### Update the app

Push to `main`. GitHub runs every test, applies new database changes, deploys, then checks that the site answers. If a test fails, nothing goes live. Changes only to `docs/` or `.md` files don't deploy. Watch it under **Actions** in the GitHub repo, where **Deploy**, **Run workflow** also starts one by hand.

Database changes go live a moment before the code, so they must also work with the version already running: add tables and columns, and remove old ones in a later update.

**Set it up once:**

1. In Cloudflare, open [Account API tokens](https://dash.cloudflare.com/?to=/:account/api-tokens) and create a custom token with two permissions: **Editor** on the **powder-weasels** Worker only (scope **Specified Workers**), and **D1: Edit** on the account (some pages say Write). The older **Workers Scripts: Edit**, marked legacy, still works in place of Editor but covers every Worker. The ready-made "Edit Cloudflare Workers" token can't change the database. If you set an end date, deploys stop working then.
2. Save it in GitHub. Paste it when asked:

```powershell
gh secret set CLOUDFLARE_API_TOKEN --repo OWNER/powder-weasels
```

3. Save your account ID, which `npx wrangler whoami` shows. As a secret it stays out of the run logs, which anyone can read if the repo is public:

```powershell
gh secret set CLOUDFLARE_ACCOUNT_ID --repo OWNER/powder-weasels
```

The app's own secrets, such as the invite code, stay in Cloudflare. Deploying doesn't change them.

**To deploy from your computer instead:**

```powershell
npm test
npm run db:migrate:remote
npm run deploy
```

To go back to the previous version, run `npx wrangler rollback`. It doesn't undo database changes or the job schedules. Setting a secret also counts as a version: if you set one since the last deploy, find the version you want with `npx wrangler deployments list` and run `npx wrangler rollback VERSION-ID`, then set that secret again. If the schedules changed in between, deploy the older code instead, or its jobs won't run. Undo the change on `main` too, or the next push brings it back. After more than a day on a version from before `0006_nws_snow.sql`, empty `nws_snow` and run that file's `INSERT` again before deploying a newer one, or the Weather Service drops out for a few hours.

### Hear about it when forecasts stop

Every 4 hours GitHub runs **Check the live site**. It fails when the site is down, when more than a fifth of the forecasts are over 8 hours old, when more than half of the snow stations have no reading in 36 hours, or when one source is missing: a weather model or past snow on more than a fifth of the mountains, or the Weather Service on more than two thirds (a third never have it). A station that is silent for 24 hours counts as having none. GitHub then emails whoever last changed the schedule in `.github/workflows/check-live.yml`, if their GitHub notification settings allow emails for failed workflows. It doesn't check that alerts and digests go out.

To run it yourself:

```powershell
node scripts/check-live.mjs
```

GitHub switches scheduled runs off in a public repo after 60 days without a commit, such as over the summer. Turn it on again under **Actions**, **Check the live site**.

### Watch the free limits

Look in the dashboard a day after the first deploy and again when a storm sets off many alerts.

| Limit on the free plan | Where to look |
|---|---|
| 10 ms of processor time per run | **powder-weasels**, **Metrics**, CPU time |
| 100,000 requests a day | **powder-weasels**, **Metrics**, requests |
| 5 million database rows read and 100,000 written a day | The **powder-weasels** D1 database, **Metrics**, Row Metrics |
| 5 timed jobs per account (this app uses all 5) | **powder-weasels**, **Settings**, Trigger Events |

Processor time is the one most likely to matter. If runs fail with "exceeded CPU":

- For the alert or digest job, lower `MAX_SENDS_PER_RUN` in `src/worker/lib/push.ts` from 8, but not below 5, or members with 5 devices get nothing. This helps the digest less, because part of its time goes to preparing the texts.
- For the list job, raise `PARTS` in `src/worker/jobs/list.ts` from 8 to 10. The list can then be two minutes older.

Then deploy again. Cloudflare's paid Workers plan also raises the limit.

### If something is wrong

| What you see | Try |
|---|---|
| "Joining is closed right now" | `INVITE_CODE` isn't set. See step 4 |
| "Managing members isn't set up on the server yet" | `ADMIN_CODE` isn't set. See step 4 |
| "Notifications aren't set up on the Powder Weasels server yet" | `VAPID_PUBLIC_KEY` isn't set |
| "The test notification couldn't be sent" | Check `VAPID_SUBJECT` and that both keys come from the same pair, then watch `npx wrangler tail powder-weasels` while you try again. Look for "push rejected" or "push failed" |
| "Too many tries" when joining | Ten wrong codes in an hour from one network. Wait an hour |
| "Old forecast" on every mountain | In the dashboard, open **powder-weasels**, then **Observability**, and look for "refresh forecasts failed". The run itself still shows as successful. A 429 means Open-Meteo is limiting requests and usually clears by itself. If nothing is there, look under Trigger Events for "exceeded CPU" |
| An email that "Check the live site" failed | Open the run and read the lines marked PROBLEM. For old forecasts, see the row above. For snow stations, look under **Observability** for "refresh conditions failed". For the Weather Service look for "refresh nws_snow failed", for past snow "refresh snow_history failed", and for a missing model "refresh forecasts failed". If the USDA's SNOTEL service is down, wait. If the site didn't answer at all, check the Cloudflare dashboard |
