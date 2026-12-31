// Fails when the live site is down or its data stopped updating: node scripts/check-live.mjs [address]
const site = process.argv[2] ?? 'https://powder-weasels.roma-apps.workers.dev';
const FORECAST_HOURS = 8;
const STATION_HOURS = 36;

async function get(path) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(site + path, { signal: AbortSignal.timeout(20_000) });
      if (!res.ok) throw new Error(`${path} answered ${res.status}`);
      return res;
    } catch (error) {
      if (attempt === 4) throw error;
      await new Promise((done) => setTimeout(done, attempt * 10_000));
    }
  }
}

const olderThan = (iso, hours) => !iso || Date.now() - Date.parse(iso) > hours * 3_600_000;

await get('/');
const mountains = await (await get('/api/v2/mountains')).json();
const withStation = mountains.filter((m) => m.mountain.snotel);
const oldForecasts = mountains.filter((m) => olderThan(m.forecastAt, FORECAST_HOURS));
const oldStations = withStation.filter((m) => olderThan(m.conditions?.observedAt, STATION_HOURS));

console.log(`${oldForecasts.length} of ${mountains.length} forecasts are more than ${FORECAST_HOURS} hours old.`);
console.log(`${oldStations.length} of ${withStation.length} snow stations have no reading, or one more than ${STATION_HOURS} hours old.`);

// A few can fail on their own, so only a pattern counts.
if (mountains.length === 0 || oldForecasts.length > mountains.length / 5 || oldStations.length > withStation.length / 2) {
  console.error('The live site has stopped updating. docs/DEPLOY.md, "If something is wrong", says where to look.');
  process.exitCode = 1;
}
