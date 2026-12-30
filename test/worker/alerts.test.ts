import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runAlerts } from '../../src/worker/jobs/alerts.ts';
import { addMember, clearDb, endpointFor, follow, pushEnv, readPush, setForecast, type SentPush } from './push-helpers.ts';

const HOUR = 3600;
const NOON = Date.parse('2027-01-15T19:00:00Z') / 1000; // 12:00 in Denver
const amounts = (agreed: number) => ({ gfs: agreed + 4, ecmwf: agreed, gem: agreed / 2 });

let sent: SentPush[] = [];
let answer: (endpoint: string) => number | Promise<number>;

beforeEach(async () => {
  sent = [];
  answer = () => 201;
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const status = await answer(String(input));
    if (status === 201) sent.push(await readPush(input, init));
    return new Response(null, { status });
  });
  await clearDb();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Runs the job and returns what it delivered. */
async function run(now: number): Promise<SentPush[]> {
  sent = [];
  await runAlerts(pushEnv, now);
  return sent;
}
const state = async () =>
  (await env.DB.prepare('SELECT member_id, last_amount_in, last_sent_at FROM alert_state ORDER BY member_id').all()).results;

describe('one follow of 6" in 48 h', () => {
  beforeEach(async () => {
    await addMember('sam');
    await follow('sam', 'snowbird', 6, 48);
  });
  const at = async (now: number, agreed: number) => {
    await setForecast('snowbird', now, amounts(agreed));
    return run(now);
  };

  it('alerts when the agreed amount first reaches the threshold, once', async () => {
    expect(await at(NOON, 5.9)).toHaveLength(0);
    expect(await state()).toEqual([]);

    const [push] = await at(NOON + HOUR, 6);
    expect(push).toEqual({
      endpoint: endpointFor('sam'),
      payload: {
        title: 'Snow alert: Snowbird',
        body: '6" at the summit in the next 48 h (models: 3-10")',
        url: '/m/snowbird',
        tag: 'storm-snowbird',
      },
    });
    expect(await state()).toEqual([{ member_id: 'sam', last_amount_in: 6, last_sent_at: NOON + HOUR }]);

    expect(await at(NOON + 2 * HOUR, 8)).toHaveLength(0);
  });

  it('ignores a single snowy model', async () => {
    await setForecast('snowbird', NOON, { gfs: 30, ecmwf: 2, gem: 1 });
    expect(await run(NOON)).toHaveLength(0);
  });

  it('updates at 1.5x, but only 12 h after the last alert', async () => {
    const eightPm = NOON + 8 * HOUR;
    await at(eightPm, 6);
    expect(await at(eightPm + 11 * HOUR, 9)).toHaveLength(0);
    expect(await at(eightPm + 12 * HOUR, 8.9)).toHaveLength(0);
    const [push] = await at(eightPm + 12 * HOUR, 9);
    expect(push!.payload.title).toBe('Forecast is up: Snowbird');
    expect(await state()).toEqual([{ member_id: 'sam', last_amount_in: 9, last_sent_at: eightPm + 12 * HOUR }]);
  });

  it('re-arms only below 0.7x the threshold', async () => {
    await at(NOON, 6);
    await at(NOON + HOUR, 4.3);
    expect(await state()).toHaveLength(1);
    expect(await at(NOON + 2 * HOUR, 6)).toHaveLength(0);

    await at(NOON + 3 * HOUR, 4.1);
    expect(await state()).toEqual([]);
    expect(await at(NOON + 4 * HOUR, 6)).toHaveLength(1);
  });

  it('re-arms once the window has passed', async () => {
    await at(NOON, 6);
    await at(NOON + 48 * HOUR - 1800, 6);
    expect(await state()).toHaveLength(1);
    await at(NOON + 48 * HOUR, 6);
    expect(await state()).toEqual([]);
    expect(await at(NOON + 48 * HOUR + 1800, 6)).toHaveLength(1);
  });

  it('changes nothing when fewer than two models are available', async () => {
    await at(NOON, 6);
    await setForecast('snowbird', NOON + 48 * HOUR, { gfs: 1, ecmwf: null, gem: null });
    expect(await run(NOON + 48 * HOUR)).toHaveLength(0);
    expect(await state()).toHaveLength(1);
  });

  it('ignores a forecast older than 12 h', async () => {
    await setForecast('snowbird', NOON, amounts(10), { fetchedAt: NOON - 12 * HOUR - 1 });
    expect(await run(NOON)).toHaveLength(0);
    await setForecast('snowbird', NOON, amounts(10), { fetchedAt: NOON - 12 * HOUR });
    expect(await run(NOON)).toHaveLength(1);
  });

  it('stays quiet from 22:00 and sends in the morning', async () => {
    const tenPm = NOON + 10 * HOUR;
    expect(await at(tenPm, 10)).toHaveLength(0);
    expect(await at(tenPm + 8 * HOUR - 60, 10)).toHaveLength(0);
    expect(await state()).toEqual([]);
    expect(await at(tenPm + 8 * HOUR, 10)).toHaveLength(1);
  });

  it('still sends at 21:59', async () => {
    expect(await at(NOON + 10 * HOUR - 60, 10)).toHaveLength(1);
  });

  it('leaves state alone during quiet hours', async () => {
    await at(NOON, 6);
    await at(NOON + 11 * HOUR, 0);
    expect(await state()).toHaveLength(1);
  });

  it.each([500, 410])('records nothing when every device answers %i', async (status) => {
    answer = () => status;
    await at(NOON, 10);
    expect(await state()).toEqual([]);
  });

  it('keeps the old state when an update cannot be delivered', async () => {
    await at(NOON - 5 * HOUR, 6);
    answer = () => 500;
    await at(NOON + 7 * HOUR, 12);
    expect(await state()).toEqual([{ member_id: 'sam', last_amount_in: 6, last_sent_at: NOON - 5 * HOUR }]);
  });

  it('does not lose other alerts when a follow is removed while sending', async () => {
    await addMember('kim');
    await follow('kim', 'snowbird', 6, 48);
    answer = async (endpoint) => {
      if (endpoint === endpointFor('sam')) await env.DB.prepare("DELETE FROM follows WHERE member_id = 'sam'").run();
      return 201;
    };
    expect(await at(NOON, 10)).toHaveLength(2);
    expect(await state()).toMatchObject([{ member_id: 'kim' }]);
  });
});

it('uses the band and window of the follow', async () => {
  await addMember('base');
  await follow('base', 'snowbird', 1, 72, 'base');
  await addMember('short');
  await follow('short', 'snowbird', 6, 24);
  await setForecast('snowbird', NOON, amounts(12), { overHours: 72 }); // 4" per day, summit only
  expect(await run(NOON)).toHaveLength(0);
});

it('one device is enough, and one broken member does not stop the others', async () => {
  await addMember('sam', { devices: ['sam-old', 'sam-phone'] });
  await addMember('lost', { timezone: 'Not/AZone' });
  await addMember('kim');
  for (const id of ['sam', 'lost', 'kim']) await follow(id, 'snowbird');
  await setForecast('snowbird', NOON, amounts(10));
  answer = (endpoint) => {
    if (endpoint === endpointFor('sam-old')) throw new TypeError('connection reset');
    return 201;
  };
  expect((await run(NOON)).map((p) => p.endpoint).sort()).toEqual([endpointFor('kim'), endpointFor('sam-phone')]);
  expect(await state()).toMatchObject([{ member_id: 'kim' }, { member_id: 'sam' }]);
});

it('skips unreadable forecasts without stopping the others', async () => {
  await addMember('sam');
  await follow('sam', 'snowbird');
  await setForecast('snowbird', NOON, amounts(10));
  await env.DB.prepare('INSERT INTO forecasts VALUES (?, ?, ?, ?)').bind('alta', NOON, NOON, '{}').run();
  await follow('sam', 'alta');
  expect(await run(NOON)).toHaveLength(1);
});

it('sends at most 8 per run and the rest in the next', async () => {
  for (let i = 0; i < 13; i++) {
    await addMember(`m${i}`);
    await follow(`m${i}`, 'snowbird');
  }
  await setForecast('snowbird', NOON, amounts(10));
  const first = await run(NOON);
  expect(first).toHaveLength(8);
  const second = await run(NOON + 1800);
  expect(second).toHaveLength(5);
  expect(new Set([...first, ...second].map((p) => p.endpoint)).size).toBe(13);
  expect(await run(NOON + 3600)).toHaveLength(0);
});

it('records sends as it goes, so a run cut short does not repeat them all', async () => {
  for (let i = 0; i < 8; i++) {
    await addMember(`m${i}`);
    await follow(`m${i}`, 'snowbird');
  }
  await setForecast('snowbird', NOON, amounts(10));
  const recordedAtSend: number[] = [];
  answer = async () => {
    recordedAtSend.push((await state()).length);
    return 201;
  };
  await run(NOON);
  expect(recordedAtSend).toEqual([0, 0, 0, 0, 0, 0, 6, 6]);
});

it('counts devices, not members, towards the cap', async () => {
  for (let i = 0; i < 3; i++) {
    await addMember(`m${i}`, { devices: [0, 1, 2].map((d) => `m${i}-${d}`) });
    await follow(`m${i}`, 'snowbird');
  }
  await setForecast('snowbird', NOON, amounts(10));
  expect(await run(NOON)).toHaveLength(6);
  expect(await run(NOON + 1800)).toHaveLength(3);
});
