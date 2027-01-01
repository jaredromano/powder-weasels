// Fails when the live site is down, stopped updating or lost a source: node scripts/check-live.mjs [address]
import { liveProblems } from './live-problems.mjs';

const site = process.argv[2] ?? 'https://powder-weasels.roma-apps.workers.dev';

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

await get('/');
const results = liveProblems(await (await get('/api/v2/mountains')).json(), Date.now());
for (const { text, bad } of results) console.log(bad ? `PROBLEM: ${text}` : text);
if (results.some((r) => r.bad)) {
  console.error('docs/DEPLOY.md, "If something is wrong", says where to look.');
  process.exitCode = 1;
}
