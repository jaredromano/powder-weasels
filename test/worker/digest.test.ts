import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runDigest } from '../../src/worker/jobs/digest.ts';
import { addMember, clearDb, endpointFor, follow, pushEnv, readPush, setForecast, type SentPush } from './push-helpers.ts';

const HOUR = 3600;
const SIX_AM = Date.parse('2027-01-15T13:00:00Z') / 1000; // 06:00 in Denver
const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const geminiEnv = { ...pushEnv, GEMINI_API_KEY: 'secret-key' };

let sent: SentPush[] = [];
let geminiCalls: { url: string; init: RequestInit }[] = [];
let gemini: () => Response | Promise<Response>;
let pushStatus: number;

const interaction = (text: string, status = 'completed') =>
  Response.json({ status, steps: [{ type: 'thought' }, { type: 'model_output', content: [{ type: 'text', text }] }] });
const digests = (...entries: unknown[]) => interaction(JSON.stringify({ digests: entries }));

beforeEach(async () => {
  sent = [];
  geminiCalls = [];
  pushStatus = 201;
  gemini = () => digests({ id: 'snowbird', text: 'Ten inches, then clearing.' });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).includes('googleapis.com')) {
      geminiCalls.push({ url: String(input), init: init! });
      return gemini();
    }
    if (pushStatus === 201) sent.push(await readPush(input, init));
    return new Response(null, { status: pushStatus });
  });
  await clearDb();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function run(now: number, runEnv = pushEnv): Promise<SentPush[]> {
  sent = [];
  await runDigest(runEnv, now);
  return sent;
}
const stored = async () => (await env.DB.prepare('SELECT mountain_id, digest_date, text, source, fetched_at FROM digests').all()).results;

async function samFollowsSnowbird() {
  await addMember('sam', { digest: true });
  await follow('sam', 'snowbird');
  await setForecast('snowbird', SIX_AM, { gfs: 14, ecmwf: 10, gem: 6 });
}

it('sends a template digest once per local date', async () => {
  await samFollowsSnowbird();
  expect(await run(SIX_AM - 60)).toHaveLength(0);
  expect(await run(SIX_AM)).toEqual([
    {
      endpoint: endpointFor('sam'),
      payload: {
        title: 'Snowbird: 10" in the next 72 h',
        body: 'Snowbird: 10" at the summit in the next 72 h (models: 6-14").',
        url: '/',
        tag: 'digest',
      },
    },
  ]);
  expect(geminiCalls).toHaveLength(0);
  expect(await run(SIX_AM + 1800)).toHaveLength(0);

  const tomorrow = SIX_AM + 24 * HOUR;
  await setForecast('snowbird', tomorrow, { gfs: 0, ecmwf: 0, gem: 0 });
  const [push] = await run(tomorrow);
  expect(push!.payload).toMatchObject({ title: 'Snow digest', body: 'Snowbird: Little or no snow in the next 72 h (models: 0").' });
});

it('sends until 09:59 and not after', async () => {
  await samFollowsSnowbird();
  expect(await run(SIX_AM + 4 * HOUR)).toHaveLength(0);
  expect(await run(SIX_AM + 4 * HOUR - 60)).toHaveLength(1);
});

it('sends only to members who asked, have a device and follow something', async () => {
  await samFollowsSnowbird();
  await addMember('off');
  await follow('off', 'snowbird');
  await addMember('no-device', { digest: true, devices: [] });
  await follow('no-device', 'snowbird');
  await addMember('no-follow', { digest: true });
  expect((await run(SIX_AM)).map((p) => p.endpoint)).toEqual([endpointFor('sam')]);
});

it('tries again when no device could be reached', async () => {
  await samFollowsSnowbird();
  pushStatus = 500;
  await run(SIX_AM);
  pushStatus = 201;
  expect(await run(SIX_AM + 1800)).toHaveLength(1);
});

it('waits for a current forecast instead of sending an old one', async () => {
  await samFollowsSnowbird();
  await setForecast('snowbird', SIX_AM, { gfs: 14, ecmwf: 10, gem: 6 }, { fetchedAt: SIX_AM - 13 * HOUR });
  expect(await run(SIX_AM)).toHaveLength(0);
  await setForecast('snowbird', SIX_AM + 1800, { gfs: 14, ecmwf: 10, gem: 6 });
  expect(await run(SIX_AM + 1800)).toHaveLength(1);
});

it('lists followed mountains snowiest first', async () => {
  await samFollowsSnowbird();
  await follow('sam', 'alta');
  await follow('sam', 'brighton');
  await setForecast('alta', SIX_AM, { gfs: 20, ecmwf: 18, gem: 15 });
  await setForecast('brighton', SIX_AM, { gfs: 3, ecmwf: null, gem: null });
  const [push] = await run(SIX_AM);
  expect(push!.payload.title).toBe('Alta: 18" in the next 72 h');
  expect(push!.payload.body.split('\n').map((line) => line.split(':')[0])).toEqual(['Alta', 'Snowbird', 'Brighton']);
  expect(push!.payload.body).toContain('Brighton: Not enough model data for the next 72 h.');
});

it('asks Gemini once per mountain and forecast and shares the text', async () => {
  await samFollowsSnowbird();
  await addMember('kim', { digest: true, timezone: 'America/Los_Angeles' });
  await follow('kim', 'snowbird');

  const [toSam] = await run(SIX_AM, geminiEnv);
  expect(toSam!.payload.body).toBe('Snowbird: Ten inches, then clearing.\nSummaries are AI-written.');
  const [toKim] = await run(SIX_AM + HOUR, geminiEnv);
  expect(toKim).toMatchObject({ endpoint: endpointFor('kim'), payload: { body: toSam!.payload.body } });
  expect(geminiCalls).toHaveLength(1);
  expect(await stored()).toEqual([
    { mountain_id: 'snowbird', digest_date: '2027-01-15', text: 'Ten inches, then clearing.', source: 'gemini', fetched_at: SIX_AM },
  ]);
});

it('writes new text when the forecast changed between two members\' mornings', async () => {
  await samFollowsSnowbird();
  await addMember('kim', { digest: true, timezone: 'America/Los_Angeles' });
  await follow('kim', 'snowbird');
  await addMember('lee', { digest: true, timezone: 'Pacific/Honolulu' });
  await follow('lee', 'snowbird');

  await run(SIX_AM, geminiEnv);
  await setForecast('snowbird', SIX_AM + HOUR, { gfs: 5, ecmwf: 3, gem: 2 });
  gemini = () => digests({ id: 'snowbird', text: 'Three inches.' });
  const [toKim] = await run(SIX_AM + HOUR, geminiEnv);
  expect(toKim!.payload).toMatchObject({
    title: 'Snowbird: 3" in the next 72 h',
    body: 'Snowbird: Three inches.\nSummaries are AI-written.',
  });
  expect(geminiCalls).toHaveLength(2);
  expect(await stored()).toMatchObject([{ text: 'Three inches.', fetched_at: SIX_AM + HOUR }]);

  await setForecast('snowbird', SIX_AM + 3 * HOUR, { gfs: 9, ecmwf: 8, gem: 7 });
  const [toLee] = await run(SIX_AM + 3 * HOUR);
  expect(toLee!.payload).toMatchObject({
    title: 'Snowbird: 8" in the next 72 h',
    body: 'Snowbird: 8" at the summit in the next 72 h (models: 7-9").',
  });
});

it('sends Gemini forecast numbers only, with the key in a header', async () => {
  await samFollowsSnowbird();
  await run(SIX_AM, geminiEnv);
  const { url, init } = geminiCalls[0]!;
  expect(url).toBe(GEMINI_URL);
  expect(new Headers(init.headers).get('x-goog-api-key')).toBe('secret-key');
  expect(init.redirect).toBe('manual');

  const body = JSON.parse(init.body as string) as { input: string; store: boolean; model: string };
  expect(body).toMatchObject({ store: false, model: env.GEMINI_MODEL });
  const range = { agreed: 10, low: 6, high: 14 };
  expect(JSON.parse(body.input)).toEqual([
    {
      id: 'snowbird',
      name: 'Snowbird',
      snowIn: { next24h: range, next48h: range, next72h: range },
      next24h: { summitLowF: 20, summitHighF: 20, summitMaxWindMph: 15 },
    },
  ]);
  expect(init.body).not.toMatch(/sam|Denver|push\.apple|secret-key/);
});

it.each<[string, () => Response | Promise<Response>]>([
  ['an error status', () => new Response('quota', { status: 429 })],
  ['a timeout', () => Promise.reject(new DOMException('timed out', 'TimeoutError'))],
  ['a cut-off answer', () => interaction('{"digests":[{"id":"snow', 'incomplete')],
  ['text that is not JSON', () => interaction('Sure! Here are your digests')],
  ['a different JSON shape', () => interaction('{"digests":"none"}')],
  ['an unknown response shape', () => Response.json({ candidates: [] })],
  ['a missing mountain', () => digests({ id: 'elsewhere', text: 'Snow.' })],
  ['an oversized text', () => digests({ id: 'snowbird', text: 'x'.repeat(241) })],
  ['an empty text', () => digests({ id: 'snowbird', text: ' \n ' })],
  ['a wrong type', () => digests({ id: 'snowbird', text: 12 })],
])('falls back to the template after %s', async (_, response) => {
  await samFollowsSnowbird();
  gemini = response;
  const [push] = await run(SIX_AM, geminiEnv);
  expect(push!.payload.body).toBe('Snowbird: 10" at the summit in the next 72 h (models: 6-14").');
  expect(await stored()).toMatchObject([{ mountain_id: 'snowbird', source: 'template' }]);
});

it('keeps valid entries next to an invalid one, as single-line text', async () => {
  await samFollowsSnowbird();
  await follow('sam', 'alta');
  await setForecast('alta', SIX_AM, { gfs: 5, ecmwf: 5, gem: 5 });
  gemini = () => digests({ id: 'alta' }, { id: 'snowbird', text: 'Deep\n\u0007 day.' });
  const [push] = await run(SIX_AM, geminiEnv);
  expect(push!.payload.body.split('\n')).toEqual([
    'Snowbird: Deep day.',
    'Alta: 5" at the summit in the next 72 h (models: 5").',
    'Summaries are AI-written.',
  ]);
});

it('sends at most 8 per run and the rest in the next', async () => {
  await setForecast('snowbird', SIX_AM, { gfs: 14, ecmwf: 10, gem: 6 });
  for (let i = 0; i < 11; i++) {
    await addMember(`m${i}`, { digest: true });
    await follow(`m${i}`, 'snowbird');
  }
  expect(await run(SIX_AM)).toHaveLength(8);
  expect(await run(SIX_AM + 1800)).toHaveLength(3);
});
