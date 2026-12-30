// Builds the app and serves it with its own database and fixed forecasts, so tests never touch live services,
// your local data or .dev.vars.
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { MOUNTAINS } from '../../src/shared/mountains.ts';
import { BANDS } from '../../src/shared/types.ts';
import { localDays } from '../../src/worker/lib/local-days.ts';
import { INVITE_CODE, NO_FORECAST, OLD_FORECAST, SNOWY } from './data.ts';

const port = process.argv[2]!;
const DIR = '.wrangler/e2e';
const now = Math.floor(Date.now() / 1000);

const env = { ...process.env, CI: '1', WRANGLER_HIDE_BANNER: 'true' };
const node = (...args: string[]) => {
  const { status } = spawnSync(process.execPath, args, { stdio: 'inherit', env });
  if (status !== 0) process.exit(status ?? 1);
};
const WRANGLER = 'node_modules/wrangler/bin/wrangler.js';

rmSync(DIR, { recursive: true, force: true });
mkdirSync(DIR, { recursive: true });
writeFileSync(`${DIR}/seed.sql`, seedSql());
node('node_modules/vite/bin/vite.js', 'build', '--outDir', `${DIR}/dist`, '--logLevel', 'warn');
node(WRANGLER, 'd1', 'migrations', 'apply', 'DB', '--local', '--persist-to', `${DIR}/state`);
node(WRANGLER, 'd1', 'execute', 'DB', '--local', '--persist-to', `${DIR}/state`, '--file', `${DIR}/seed.sql`);
spawn(
  process.execPath,
  [
    WRANGLER, 'dev', '--port', port, '--inspector-port', String(Number(port) + 1000),
    '--persist-to', `${DIR}/state`, '--assets', `${DIR}/dist`, '--show-interactive-dev-session=false',
    // Empty values keep keys in .dev.vars out of the tests.
    '--var', `INVITE_CODE:${INVITE_CODE}`, '--var', 'VAPID_PUBLIC_KEY:', '--var', 'GEMINI_API_KEY:',
  ],
  { stdio: 'inherit', env },
);

function seedSql(): string {
  const forecasts = MOUNTAINS.filter((m) => m.id !== NO_FORECAST).map((m) => {
    const days = localDays(m.timezone, now, 7);
    const startHour = days[0]!.start;
    const hours = (days.at(-1)!.end - startHour) / 3600;
    const every = (value: number) => Array<number>(hours).fill(value);
    // Per day: GFS 12", ECMWF 6", GEM 3". Two models reach 6".
    const snow = m.id === SNOWY ? { gfs: every(0.5), ecmwf: every(0.25), gem: every(0.125) } : { gfs: every(0), ecmwf: every(0), gem: every(0) };
    const data = {
      startHour,
      snowIn: Object.fromEntries(BANDS.map((band) => [band, snow])),
      summitTempF: { gfs: every(18), ecmwf: every(20), gem: every(22) },
      summitWindMph: { gfs: every(15), ecmwf: every(20), gem: every(25) },
      freezingLevelFt: every(4000),
    };
    const fetchedAt = now - (m.id === OLD_FORECAST ? 20 : 1) * 3600;
    return `INSERT INTO forecasts VALUES ('${m.id}', ${fetchedAt}, ${fetchedAt}, '${JSON.stringify(data)}');`;
  });
  const { snotel } = MOUNTAINS.find((m) => m.id === SNOWY)!;
  const today = localDays('America/Denver', now, 1)[0]!.date;
  const past = localDays('America/Denver', now, 7, -7).map((d) => d.date);
  const daily = (value: number) => [...past.map(() => value), 0];
  const snow = { gfs: daily(2), ecmwf: daily(1), gem: daily(0.5) };
  const history = { dates: [...past, today], snowIn: { base: snow, mid: snow, summit: snow } };
  const conditions = {
    stationName: snotel!.name,
    stationElevationFt: snotel!.elevationFt,
    distanceMi: snotel!.distanceMi,
    observedAt: new Date((now - 3600) * 1000).toISOString(),
    depthIn: 64,
    depthChange24hIn: 5,
    depthChange7dIn: 11,
    sweIn: 18.4,
    tempF: 19,
    gainsIn: Object.fromEntries(past.map((date, i) => [date, i === 6 ? 9 : 0])),
  };
  return [
    ...forecasts,
    `INSERT INTO conditions VALUES ('${SNOWY}', ${now}, ${now}, '${JSON.stringify(conditions)}');`,
    `INSERT INTO snow_history VALUES ('${SNOWY}', ${now}, ${now}, '${JSON.stringify(history)}');`,
  ].join('\n');
}
