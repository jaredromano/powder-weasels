// Checks the mountain catalog against live sources. Run: node scripts/verify-mountains.mjs
// Exits 1 on any flag. Report links that block scripts are listed as notes to check by hand.
import { MOUNTAINS } from '../src/shared/mountains.ts';

const FT_PER_M = 3.28084;
const AWDB = 'https://wcc.sc.egov.usda.gov/awdbRestApi/services/v1';
const flags = [];
const notes = [];
const flag = (id, message) => flags.push(`${id}: ${message}`);

async function getJson(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(45_000) });
  if (!res.ok) throw new Error(`${res.status} from ${url}`);
  return res.json();
}

function milesBetween(lat1, lon1, lat2, lon2) {
  const rad = (deg) => (deg * Math.PI) / 180;
  const h =
    Math.sin(rad(lat2 - lat1) / 2) ** 2 +
    Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lon2 - lon1) / 2) ** 2;
  return 2 * 3958.8 * Math.asin(Math.sqrt(h));
}

function checkStatic() {
  const seen = new Set();
  for (const m of MOUNTAINS) {
    if (seen.has(m.id)) flag(m.id, 'duplicate id');
    seen.add(m.id);
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(m.id)) flag(m.id, 'id is not kebab-case');
    const { base, mid, summit } = m.elevationFt;
    if (!(base < mid && mid < summit)) flag(m.id, `elevations out of order: ${base}, ${mid}, ${summit}`);
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: m.timezone });
    } catch {
      flag(m.id, `invalid timezone ${m.timezone}`);
    }
  }
}

async function checkTerrain() {
  const lats = MOUNTAINS.map((m) => m.lat).join(',');
  const lons = MOUNTAINS.map((m) => m.lon).join(',');
  const { elevation } = await getJson(
    `https://api.open-meteo.com/v1/elevation?latitude=${lats}&longitude=${lons}`,
  );
  MOUNTAINS.forEach((m, i) => {
    const ft = Math.round(elevation[i] * FT_PER_M);
    const { base, mid, summit } = m.elevationFt;
    if (!(ft >= base - 1000 && ft <= summit + 1000)) flag(m.id, `terrain at the point is ${ft} ft, outside ${base}-${summit}`);
    else if (ft < mid) notes.push(`${m.id}: point is on the lower mountain (${ft} ft)`);
  });
}

async function checkStations() {
  const withStation = MOUNTAINS.filter((m) => m.snotel);
  const triplets = [...new Set(withStation.map((m) => m.snotel.triplet))].join(',');
  const stationTime = (ms) => new Date(ms - 8 * 3_600_000).toISOString().slice(0, 16).replace('T', ' ');
  const data = new URLSearchParams({
    stationTriplets: triplets,
    elements: 'SNWD',
    duration: 'HOURLY',
    beginDate: stationTime(Date.now() - 24 * 3_600_000),
    endDate: stationTime(Date.now()),
  });
  const [stations, readings] = await Promise.all([
    getJson(`${AWDB}/stations?stationTriplets=${triplets}&activeOnly=true`),
    getJson(`${AWDB}/data?${data}`),
  ]);
  const stationById = new Map(stations.map((s) => [s.stationTriplet, s]));
  const reporting = new Set(
    readings
      .filter((r) => r.data.some((d) => d.values.some((v) => v.value != null)))
      .map((r) => r.stationTriplet),
  );

  for (const { id, lat, lon, elevationFt, snotel } of withStation) {
    const live = stationById.get(snotel.triplet);
    if (!live) {
      flag(id, `station ${snotel.triplet} is not active`);
      continue;
    }
    if (live.name !== snotel.name) flag(id, `station name is "${live.name}", catalog has "${snotel.name}"`);
    if (live.elevation !== snotel.elevationFt) flag(id, `station is at ${live.elevation} ft, catalog has ${snotel.elevationFt}`);
    const miles = milesBetween(lat, lon, live.latitude, live.longitude);
    if (Math.abs(miles - snotel.distanceMi) > 0.1) flag(id, `station is ${miles.toFixed(1)} mi away, catalog has ${snotel.distanceMi}`);
    if (!reporting.has(snotel.triplet)) flag(id, `${snotel.name} reported no snow depth in the last 24 h`);
    if (miles > 10) notes.push(`${id}: ${snotel.name} is ${miles.toFixed(1)} mi away`);
    if (live.elevation < elevationFt.base || live.elevation > elevationFt.summit)
      notes.push(`${id}: ${snotel.name} (${live.elevation} ft) is outside base-summit`);
  }
}

async function checkReportUrl(m) {
  try {
    const res = await fetch(m.reportUrl, {
      headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36' },
      signal: AbortSignal.timeout(45_000),
    });
    const body = await res.text();
    if (res.status === 404 || res.status === 410) flag(m.id, `report page is ${res.status}: ${m.reportUrl}`);
    // Bot walls often answer 200 with a tiny page.
    else if (!res.ok || body.length < 5000) notes.push(`${m.id}: report page blocks scripts (${res.status}), check by hand: ${m.reportUrl}`);
  } catch (err) {
    notes.push(`${m.id}: report page could not be fetched (${err.message}), check by hand: ${m.reportUrl}`);
  }
}

checkStatic();
const checks = await Promise.allSettled([checkTerrain(), checkStations(), ...MOUNTAINS.map(checkReportUrl)]);
for (const c of checks) if (c.status === 'rejected') flags.push(`check failed: ${c.reason.message}`);

console.log(`${MOUNTAINS.length} mountains, ${flags.length} flags, ${notes.length} notes`);
for (const f of flags) console.log(`FLAG ${f}`);
for (const n of notes) console.log(`note ${n}`);
process.exitCode = flags.length ? 1 : 0;
