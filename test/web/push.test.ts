import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { pushWanted, registerDevice, removeDevice } from '../../src/web/lib/push.ts';

const KEY = 'BAQI'; // decodes to the bytes below
const KEY_BYTES = new Uint8Array([4, 4, 8]);
const calls: string[] = [];
let current: ReturnType<typeof subscription> | null;
let failing: string | null;

function subscription(name: string, key: Uint8Array) {
  return {
    endpoint: name,
    options: { applicationServerKey: key.buffer },
    toJSON: () => ({ endpoint: name, expirationTime: null, keys: { p256dh: 'p', auth: 'a' } }),
    unsubscribe: async () => {
      calls.push(`unsubscribe ${name}`);
      current = null;
    },
  };
}

beforeEach(() => {
  calls.length = 0;
  current = null;
  failing = null;
  const stored = new Map<string, string>();
  const pushManager = {
    getSubscription: async () => current,
    subscribe: async ({ applicationServerKey }: { applicationServerKey: Uint8Array }) => {
      calls.push('subscribe');
      if (failing === 'subscribe') throw new DOMException('no push service', 'AbortError');
      return (current = subscription('new', applicationServerKey));
    },
  };
  const registration = { pushManager };
  vi.stubGlobal('navigator', { serviceWorker: { register: async () => registration, ready: Promise.resolve(registration) } });
  vi.stubGlobal('window', { PushManager: class {}, Notification: class {} });
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => stored.get(k) ?? null,
    setItem: (k: string, v: string) => stored.set(k, v),
    removeItem: (k: string) => stored.delete(k),
  });
  vi.stubGlobal('fetch', async (_url: string, init: { method: string; body?: string }) => {
    const { endpoint } = JSON.parse(init.body ?? '{}');
    calls.push(`${init.method} ${endpoint}`);
    if (failing === init.method) throw new TypeError('Failed to fetch');
    return Response.json({ id: 'm1' });
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('subscribes and saves the device', async () => {
  await registerDevice(KEY);
  expect(calls).toEqual(['subscribe', 'POST new']);
  expect(pushWanted()).toBe(true);
});

it('saves an existing subscription again without replacing it', async () => {
  current = subscription('old', KEY_BYTES);
  await registerDevice(KEY);
  expect(calls).toEqual(['POST old']);
});

it('replaces a subscription made with another VAPID key', async () => {
  current = subscription('old', new Uint8Array([4, 4, 9]));
  await registerDevice(KEY);
  expect(calls).toEqual(['DELETE old', 'unsubscribe old', 'subscribe', 'POST new']);
});

it.each([
  ['POST', { code: 'network' }],
  ['subscribe', { code: 'push' }],
])('does not count as on when %s fails', async (step, failure) => {
  failing = step;
  await expect(registerDevice(KEY)).rejects.toMatchObject(failure);
  expect(pushWanted()).toBe(false);
});

it('stays on when turning off fails, and turns off fully when it works', async () => {
  await registerDevice(KEY);
  failing = 'DELETE';
  await expect(removeDevice()).rejects.toMatchObject({ code: 'network' });
  expect([pushWanted(), current?.endpoint]).toEqual([true, 'new']);
  failing = null;
  await removeDevice();
  expect([pushWanted(), current]).toEqual([false, null]);
});
