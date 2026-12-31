import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Me } from '../../src/shared/types.ts';
import { sendPush } from '../../src/worker/lib/push.ts';
import { call, expectError, join, resetMembers } from './member-client.ts';

// The pool loads the worker before this file, and a mock can't reach modules already loaded.
vi.hoisted(() => vi.resetModules());
vi.mock('../../src/worker/lib/push.ts', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  sendPush: vi.fn(async () => 'sent'),
}));

const FOLLOW = { thresholdIn: 6, windowHours: 48, band: 'summit' };
const KEYS = { p256dh: `B${'a'.repeat(86)}`, auth: 'b'.repeat(22) };
const subscription = (name: string) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/${name}`, keys: KEYS });
const joinBody = { inviteCode: 'test-invite', displayName: 'Ana', timezone: 'America/Denver' };

const count = async (table: string) =>
  (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())!.n;
const addAlertState = (memberId: string) =>
  env.DB.prepare('INSERT INTO alert_state VALUES (?, ?, 8, 1000)').bind(memberId, 'snowbird').run();

beforeEach(resetMembers);
afterEach(() => {
  vi.useRealTimers();
  vi.mocked(sendPush).mockReset().mockResolvedValue('sent');
});

describe('config', () => {
  it('returns the public key, or null without one', async () => {
    const withKey = await call('GET', '/config', { env: { VAPID_PUBLIC_KEY: 'pub' } });
    expect(await withKey.json()).toEqual({ vapidPublicKey: 'pub' });
    const without = await call('GET', '/config', { env: { VAPID_PUBLIC_KEY: undefined } });
    expect(await without.json()).toEqual({ vapidPublicKey: null });
  });
});

describe('join', () => {
  it('creates a member and stores only a hash of the session token', async () => {
    const res = await call('POST', '/join', { body: { ...joinBody, displayName: '  Ana  ' } });
    expect(res.status).toBe(201);
    const me = await res.json<Me>();
    expect(me).toEqual({
      id: expect.any(String),
      displayName: 'Ana',
      timezone: 'America/Denver',
      digestEnabled: false,
      follows: [],
      pushDevices: 0,
      admin: false,
    });

    const cookie = res.headers.get('set-cookie')!;
    expect(cookie).toMatch(/^pp_session=[0-9a-f]{64}; Max-Age=34560000; Path=\/; HttpOnly; Secure; SameSite=Lax$/);
    const token = cookie.slice('pp_session='.length, cookie.indexOf(';'));
    const row = await env.DB.prepare('SELECT token_hash FROM members').first<{ token_hash: string }>();
    expect(row!.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(row!.token_hash).not.toBe(token);

    const again = await call('GET', '/me', { cookie: cookie.split(';')[0] });
    expect(await again.json()).toEqual(me);
  });

  it('is closed without an invite code', async () => {
    await expectError(await call('POST', '/join', { body: joinBody, env: { INVITE_CODE: undefined } }), 503, 'join_closed');
    await expectError(await call('POST', '/join', { body: { ...joinBody, inviteCode: '' }, env: { INVITE_CODE: '' } }), 503, 'join_closed');
  });

  it.each([
    ['empty name', { displayName: '   ' }],
    ['31-character name', { displayName: 'x'.repeat(31) }],
    ['control character in the name', { displayName: 'A\u0007b' }],
    ['text-direction override in the name', { displayName: 'A\u202Eb' }],
    ['made-up timezone', { timezone: 'America/Snowbird' }],
    ['offset instead of a timezone', { timezone: '+07:00' }],
    ['missing code', { inviteCode: undefined }],
  ])('rejects %s', async (_name, change) => {
    await expectError(await call('POST', '/join', { body: { ...joinBody, ...change } }), 400, 'invalid');
    expect(await count('members')).toBe(0);
  });

  it('rejects malformed JSON and a missing body', async () => {
    await expectError(await call('POST', '/join', { body: '{nope' }), 400, 'invalid');
    await expectError(await call('POST', '/join'), 400, 'invalid');
  });

  it('accepts a 30-character name', async () => {
    expect((await join('x'.repeat(30))).me.displayName).toHaveLength(30);
  });
});

describe('joining again on the same device', () => {
  it('returns the member who is already in', async () => {
    const { me, cookie } = await join('Ana');
    const res = await call('POST', '/join', { body: { ...joinBody, displayName: 'Ana again' }, cookie });
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(await res.json()).toEqual(me);
    expect(await count('members')).toBe(1);
  });

  it('works once the old member is gone', async () => {
    const { cookie } = await join('Ana');
    await call('DELETE', '/me', { cookie });
    expect((await call('POST', '/join', { body: joinBody, cookie })).status).toBe(201);
  });
});

describe('join rate limit', () => {
  const guess = (options = {}) => call('POST', '/join', { body: { ...joinBody, inviteCode: 'wrong' }, ...options });

  it('stops parallel guesses at 10 and then refuses even the right code', async () => {
    const statuses = (await Promise.all(Array.from({ length: 25 }, () => guess()))).map((r) => r.status);
    expect(statuses.filter((s) => s === 403)).toHaveLength(10);
    expect(statuses.filter((s) => s === 429)).toHaveLength(15);
    await expectError(await call('POST', '/join', { body: joinBody }), 429, 'too_many_attempts');
    expect(await count('members')).toBe(0);
    await expectError(await guess({ ip: '203.0.113.2' }), 403, 'bad_code');
  });

  it('does not count successful joins', async () => {
    for (let i = 0; i < 12; i++) await join(`Friend ${i}`);
    expect(await count('members')).toBe(12);
  });

  it('treats one IPv6 /64 as one address and stores no address', async () => {
    for (let i = 1; i <= 10; i++) await guess({ ip: `2001:db8::${i}` });
    await expectError(await guess({ ip: '2001:db8:0:0:9:9:9:9' }), 429, 'too_many_attempts');
    await expectError(await guess({ ip: '2001:db8:0:1::1' }), 403, 'bad_code');
    const { results } = await env.DB.prepare('SELECT ip_hash FROM join_attempts').all<{ ip_hash: string }>();
    for (const row of results) expect(row.ip_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('allows new attempts the next hour and prunes old rows', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-29T10:30:00Z') });
    for (let i = 0; i < 10; i++) await guess();
    await guess({ ip: '203.0.113.2' });
    await expectError(await guess(), 429, 'too_many_attempts');
    vi.setSystemTime(Date.parse('2026-12-29T11:00:00Z'));
    await expectError(await guess(), 403, 'bad_code');
    expect(await count('join_attempts')).toBe(1);
  });
});

describe('access', () => {
  const routes: [string, string][] = [
    ['GET', '/me'],
    ['PATCH', '/me'],
    ['DELETE', '/me'],
    ['PUT', '/me/follows/snowbird'],
    ['DELETE', '/me/follows/snowbird'],
    ['POST', '/me/push'],
    ['DELETE', '/me/push'],
    ['POST', '/me/push/test'],
    ['GET', '/ski-days'],
    ['PUT', '/ski-days/snowbird/2026-12-29'],
    ['DELETE', '/ski-days/snowbird/2026-12-29'],
  ];

  it.each(routes)('%s %s needs a valid session', async (method, path) => {
    await expectError(await call(method, path), 401, 'unauthenticated');
    await expectError(await call(method, path, { cookie: 'pp_session=forged' }), 401, 'unauthenticated');
  });

  it.each([['POST', '/join'], ...routes.filter(([method]) => method !== 'GET')])(
    '%s %s rejects cross-origin requests',
    async (method, path) => {
      const { cookie } = await join('Ana');
      for (const origin of ['https://evil.test', 'http://app.test', 'http://localhost:5173', 'null', null]) {
        await expectError(await call(method, path, { cookie, origin }), 403, 'bad_origin');
      }
      expect(await count('members')).toBe(1);
    },
  );

  it('allows the Vite dev origin only when the API itself is on loopback', async () => {
    const local = { body: joinBody, base: 'http://127.0.0.1:8787' };
    expect((await call('POST', '/join', { ...local, origin: 'http://localhost:5173' })).status).toBe(201);
    await expectError(await call('POST', '/join', { ...local, origin: 'http://localhost.evil.test' }), 403, 'bad_origin');
  });
});

describe('me', () => {
  it('updates only the fields sent', async () => {
    const { me, cookie } = await join('Ana');
    const on = await call('PATCH', '/me', { cookie, body: { digestEnabled: true } });
    expect(await on.json()).toEqual({ ...me, digestEnabled: true });
    const renamed = await call('PATCH', '/me', { cookie, body: { displayName: 'Bo', timezone: 'Europe/Zurich' } });
    expect(await renamed.json()).toEqual({ ...me, displayName: 'Bo', timezone: 'Europe/Zurich', digestEnabled: true });
    const off = await call('PATCH', '/me', { cookie, body: { digestEnabled: false } });
    expect((await off.json<Me>()).digestEnabled).toBe(false);
    await expectError(await call('PATCH', '/me', { cookie, body: { digestEnabled: 'yes' } }), 400, 'invalid');
  });

  it('deletes everything the member has, nothing of anyone else, and the cookie', async () => {
    const ana = await join('Ana');
    const bo = await join('Bo');
    const today = new Date().toISOString().slice(0, 10);
    for (const { me, cookie } of [ana, bo]) {
      await call('PUT', '/me/follows/snowbird', { cookie, body: FOLLOW });
      await call('POST', '/me/push', { cookie, body: subscription(me.id) });
      await call('PUT', `/ski-days/snowbird/${today}`, { cookie });
      await addAlertState(me.id);
      await env.DB.prepare('INSERT INTO digest_sends VALUES (?, ?)').bind(me.id, today).run();
    }

    const res = await call('DELETE', '/me', { cookie: ana.cookie });
    expect(res.status).toBe(204);
    expect(res.headers.get('set-cookie')).toMatch(/^pp_session=; Max-Age=0; Path=\//);
    for (const table of ['follows', 'push_subscriptions', 'ski_days', 'alert_state', 'digest_sends']) {
      const { results } = await env.DB.prepare(`SELECT member_id FROM ${table}`).all();
      expect(results, table).toEqual([{ member_id: bo.me.id }]);
    }
    await expectError(await call('GET', '/me', { cookie: ana.cookie }), 401, 'unauthenticated');
  });
});

describe('follows', () => {
  it('adds, changes and removes a follow for this member only', async () => {
    const ana = await join('Ana');
    const bo = await join('Bo');
    await call('PUT', '/me/follows/snowbird', { cookie: bo.cookie, body: FOLLOW });

    const put = await call('PUT', '/me/follows/snowbird', { cookie: ana.cookie, body: { ...FOLLOW, thresholdIn: 12 } });
    expect((await put.json<Me>()).follows).toEqual([{ mountainId: 'snowbird', ...FOLLOW, thresholdIn: 12 }]);
    const removed = await call('DELETE', '/me/follows/snowbird', { cookie: ana.cookie });
    expect((await removed.json<Me>()).follows).toEqual([]);

    const other = await call('GET', '/me', { cookie: bo.cookie });
    expect((await other.json<Me>()).follows).toEqual([{ mountainId: 'snowbird', ...FOLLOW }]);
  });

  it.each([
    ['threshold', { thresholdIn: 6.5 }],
    ['window', { windowHours: 72 }],
    ['band', { band: 'base' }],
  ])('clears the alert when the %s changes, keeping the follow', async (_name, change) => {
    const { me, cookie } = await join('Ana');
    await call('PUT', '/me/follows/snowbird', { cookie, body: FOLLOW });
    await addAlertState(me.id);
    await call('PUT', '/me/follows/snowbird', { cookie, body: FOLLOW });
    expect(await count('alert_state')).toBe(1);

    const res = await call('PUT', '/me/follows/snowbird', { cookie, body: { ...FOLLOW, ...change } });
    expect((await res.json<Me>()).follows).toEqual([{ mountainId: 'snowbird', ...FOLLOW, ...change }]);
    expect(await count('alert_state')).toBe(0);
  });

  it('rejects unknown mountains and settings out of range', async () => {
    const { cookie } = await join('Ana');
    await expectError(await call('PUT', '/me/follows/nowhere', { cookie, body: FOLLOW }), 404, 'not_found');
    for (const change of [{ thresholdIn: 0.5 }, { thresholdIn: 49 }, { windowHours: 36 }, { band: 'lodge' }]) {
      await expectError(await call('PUT', '/me/follows/snowbird', { cookie, body: { ...FOLLOW, ...change } }), 400, 'invalid');
    }
    expect(await count('follows')).toBe(0);
  });
});

describe('push devices', () => {
  it('moves an existing endpoint to the member who posts it', async () => {
    const ana = await join('Ana');
    const bo = await join('Bo');
    const added = await call('POST', '/me/push', { cookie: ana.cookie, body: subscription('phone') });
    expect((await added.json<Me>()).pushDevices).toBe(1);
    const moved = await call('POST', '/me/push', { cookie: bo.cookie, body: subscription('phone') });
    expect((await moved.json<Me>()).pushDevices).toBe(1);
    const before = await call('GET', '/me', { cookie: ana.cookie });
    expect((await before.json<Me>()).pushDevices).toBe(0);
  });

  it('allows 5 devices even in parallel, and still re-syncs one of them', async () => {
    const ana = await join('Ana');
    const bo = await join('Bo');
    const added = await Promise.all(
      Array.from({ length: 8 }, (_, i) => call('POST', '/me/push', { cookie: ana.cookie, body: subscription(`d${i}`) })),
    );
    expect(added.filter((r) => r.status === 200)).toHaveLength(5);
    expect(added.filter((r) => r.status === 409)).toHaveLength(3);

    const saved = await env.DB.prepare('SELECT endpoint FROM push_subscriptions').first<{ endpoint: string }>();
    const newKeys = { ...KEYS, auth: 'c'.repeat(22) };
    const resync = await call('POST', '/me/push', { cookie: ana.cookie, body: { ...saved, keys: newKeys } });
    expect((await resync.json<Me>()).pushDevices).toBe(5);
    const row = await env.DB.prepare('SELECT auth FROM push_subscriptions WHERE endpoint = ?').bind(saved!.endpoint).first();
    expect(row).toEqual({ auth: newKeys.auth });

    await call('POST', '/me/push', { cookie: bo.cookie, body: subscription('other') });
    await expectError(await call('POST', '/me/push', { cookie: ana.cookie, body: subscription('other') }), 409, 'too_many_devices');
  });

  it('rejects unknown push services and malformed keys', async () => {
    const { cookie } = await join('Ana');
    for (const body of [
      { endpoint: 'https://evil.test/hook', keys: KEYS },
      { ...subscription('phone'), keys: { ...KEYS, p256dh: 'short' } },
      { ...subscription('phone'), keys: { ...KEYS, auth: 'not base64url!!!!!!!!!' } },
    ]) {
      await expectError(await call('POST', '/me/push', { cookie, body }), 400, 'invalid');
    }
    expect(await count('push_subscriptions')).toBe(0);
  });

  it("removes this member's device but not another member's", async () => {
    const ana = await join('Ana');
    const bo = await join('Bo');
    await call('POST', '/me/push', { cookie: ana.cookie, body: subscription('phone') });
    const { endpoint } = subscription('phone');
    await call('DELETE', '/me/push', { cookie: bo.cookie, body: { endpoint } });
    expect(await count('push_subscriptions')).toBe(1);
    const res = await call('DELETE', '/me/push', { cookie: ana.cookie, body: { endpoint } });
    expect((await res.json<Me>()).pushDevices).toBe(0);
  });
});

describe('test notification', () => {
  const { endpoint } = subscription('phone');

  it('sends once per 30 seconds, to that device only', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-29T10:00:00Z') });
    const { cookie } = await join('Ana');
    await call('POST', '/me/push', { cookie, body: subscription('phone') });
    await call('POST', '/me/push', { cookie, body: subscription('laptop') });

    const parallel = await Promise.all([1, 2].map(() => call('POST', '/me/push/test', { cookie, body: { endpoint } })));
    expect(parallel.map((r) => r.status).sort()).toEqual([204, 429]);
    expect(sendPush).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      { id: expect.any(String), endpoint, p256dh: KEYS.p256dh, auth: KEYS.auth },
      expect.objectContaining({ tag: 'test', url: '/settings' }),
      60,
    );

    vi.setSystemTime(Date.parse('2026-12-29T10:00:30Z'));
    expect((await call('POST', '/me/push/test', { cookie, body: { endpoint } })).status).toBe(204);
  });

  it.each(['failed', 'gone'] as const)('reports a push that came back "%s"', async (result) => {
    vi.mocked(sendPush).mockResolvedValue(result);
    const { cookie } = await join('Ana');
    await call('POST', '/me/push', { cookie, body: subscription('phone') });
    await expectError(await call('POST', '/me/push/test', { cookie, body: { endpoint } }), 502, 'push_failed');
  });

  it("refuses another member's device", async () => {
    const ana = await join('Ana');
    const bo = await join('Bo');
    await call('POST', '/me/push', { cookie: ana.cookie, body: subscription('phone') });
    await expectError(await call('POST', '/me/push/test', { cookie: bo.cookie, body: { endpoint } }), 404, 'not_found');
    expect(sendPush).not.toHaveBeenCalled();
  });
});
