import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { beforeEach, expect, it, vi } from 'vitest';

const ORIGIN = 'https://weasels.test';
const source = readFileSync(new URL('../../public/sw.js', import.meta.url), 'utf8');

type Handler = (event: object) => void;
type Listeners = Record<'install' | 'activate' | 'fetch' | 'push' | 'notificationclick', Handler>;

const absolute = (key: string | Request) => new URL(typeof key === 'string' ? key : key.url, ORIGIN).href;

class FakeCache {
  entries = new Map<string, Response>();
  match = async (key: string | Request) => this.entries.get(absolute(key))?.clone();
  put = async (key: string | Request, response: Response) => void this.entries.set(absolute(key), response);
  delete = async (key: string | Request) => this.entries.delete(absolute(key));
  keys = async () => [...this.entries.keys()].map((url) => new Request(url));
  paths = () => [...this.entries.keys()].map((url) => new URL(url).pathname).sort();
}

let stores: Map<string, FakeCache>;
let server: Record<string, () => Response>;
let online: boolean;
let listeners: Listeners;
const showNotification = vi.fn();
const openWindow = vi.fn();
const matchAll = vi.fn();

const html = (build: string) => () =>
  new Response(`<script src="/assets/${build}.js"></script><link href="/assets/${build}.css">`, {
    headers: { 'content-type': 'text/html' },
  });
const file = (type: string) => () => new Response(type, { headers: { 'content-type': type } });
const deploy = (build: string) => {
  server = {
    '/': html(build),
    [`/assets/${build}.js`]: file('text/javascript'),
    [`/assets/${build}.css`]: file('text/css'),
    '/api/v2/mountains': () => Response.json([build]),
    '/api/me': () => Response.json({ id: 'm1' }),
  };
};

beforeEach(() => {
  vi.resetAllMocks();
  matchAll.mockResolvedValue([]);
  stores = new Map();
  online = true;
  deploy('one');
  listeners = {} as Listeners;
  const caches = {
    open: async (name: string) => {
      if (!stores.has(name)) stores.set(name, new FakeCache());
      return stores.get(name)!;
    },
    match: async (key: string, { cacheName }: { cacheName: string }) => stores.get(cacheName)?.match(key),
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
  };
  const self = {
    location: new URL(ORIGIN),
    skipWaiting: vi.fn(),
    registration: { showNotification },
    clients: { claim: vi.fn(), matchAll, openWindow },
    addEventListener: (type: keyof Listeners, handler: Handler) => (listeners[type] = handler),
  };
  // Like the real site, unknown paths answer with the app's page.
  const fetch = async (input: string | { url: string }) => {
    if (!online) throw new TypeError('Failed to fetch');
    const { pathname } = new URL(typeof input === 'string' ? input : input.url, ORIGIN);
    return (server[pathname] ?? server['/']!)();
  };
  const quiet = { warn: () => {} };
  // Looked up on each call, so fake timers reach the worker.
  const later = (fn: () => void, ms: number) => setTimeout(fn, ms);
  vm.runInNewContext(source, { self, caches, fetch, URL, Response, Promise, setTimeout: later, console: quiet });
});

async function dispatch(type: keyof Listeners, event: object = {}) {
  const pending: Promise<unknown>[] = [];
  let response: Promise<Response> | undefined;
  listeners[type]({
    ...event,
    waitUntil: (p: Promise<unknown>) => pending.push(p),
    respondWith: (p: Promise<Response>) => (response = p),
  });
  const result = await response;
  for (let i = 0; i < pending.length; i++) await pending[i]; // handlers may add more while running
  return result;
}
const get = (path: string, init: { mode?: string; method?: string } = {}) =>
  dispatch('fetch', { request: { url: ORIGIN + path, method: 'GET', mode: 'cors', ...init } });
const open = (path: string) => get(path, { mode: 'navigate' });
const push = (data: unknown) => dispatch('push', { data });
const click = (url: unknown) => dispatch('notificationclick', { notification: { close: vi.fn(), data: { url } } });

const GENERIC = ['Powder Weasels', expect.objectContaining({ body: expect.any(String), tag: 'general', data: { url: '/' } })];

it('shows what the push says', async () => {
  const payload = { title: 'Storm at Alta', body: '10″ coming', url: '/m/alta', tag: 'storm-alta' };
  await push({ json: () => payload });
  expect(showNotification).toHaveBeenCalledExactlyOnceWith(
    'Storm at Alta',
    expect.objectContaining({ body: '10″ coming', tag: 'storm-alta', data: { url: '/m/alta' } }),
  );
});

it.each([
  ['no data', null],
  ['text that is not JSON', { json: () => JSON.parse('storm!') }],
  ['null', { json: () => null }],
  ['wrong types', { json: () => ({ title: 5, body: {}, url: '/m/alta', tag: 'x' }) }],
  ['an empty title', { json: () => ({ title: ' ', body: 'b' }) }],
])('still shows a notification for a push with %s', async (_name, data) => {
  await push(data);
  expect(showNotification.mock.calls).toEqual([GENERIC]);
});

it.each(['https://evil.test/m/alta', '//evil.test', 'javascript:alert(1)', 'https://', undefined, 7])(
  'opens the home page instead of %s',
  async (url) => {
    await click(url);
    expect(openWindow).toHaveBeenCalledExactlyOnceWith(`${ORIGIN}/`);
  },
);

// client.url stays the address the page was loaded with, even after the app moved to another page.
it.each(['/', '/m/alta'])('takes an open window loaded at %s to the page', async (loadedAt) => {
  const client = { url: ORIGIN + loadedAt, focus: vi.fn(async () => client), navigate: vi.fn() };
  matchAll.mockResolvedValue([client]);
  await click('/m/alta');
  expect(client.navigate).toHaveBeenCalledExactlyOnceWith(`${ORIGIN}/m/alta`);
  expect(openWindow).not.toHaveBeenCalled();
});

it('serves the last forecast with its save time when offline', async () => {
  expect((await get('/api/v2/mountains'))!.headers.get('x-saved-at')).toBeNull();
  online = false;
  const saved = (await get('/api/v2/mountains'))!;
  expect(await saved.json()).toEqual(['one']);
  expect(Date.parse(saved.headers.get('x-saved-at')!)).toBeCloseTo(Date.now(), -4);
  await expect(get('/api/v2/mountains/alta')).rejects.toThrow('Failed to fetch');
});

it('serves the saved forecast when the network is slow, then keeps the late answer', async () => {
  await get('/api/v2/mountains');
  vi.useFakeTimers();
  try {
    server['/api/v2/mountains'] = () => new Promise<Response>((r) => setTimeout(() => r(Response.json(['late'])), 8000)) as never;
    const slow = get('/api/v2/mountains');
    await vi.advanceTimersByTimeAsync(9000);
    expect(await (await slow)!.json()).toEqual(['one']);
  } finally {
    vi.useRealTimers();
  }
  online = false;
  expect(await (await get('/api/v2/mountains'))!.json()).toEqual(['late']);
});

it.each<[string, () => Response]>([
  ['an error', () => Response.json({ error: {} }, { status: 500 })],
  ['a limit page', () => new Response('<h1>Error 1027</h1>', { status: 429, headers: { 'content-type': 'text/html' } })],
  ['a web page', html('one')],
])('serves the saved forecast instead of %s', async (_name, response) => {
  await get('/api/v2/mountains');
  server['/api/v2/mountains'] = response;
  for (let i = 0; i < 2; i++) expect(await (await get('/api/v2/mountains'))!.json()).toEqual(['one']);
});

it('passes on an error when nothing is saved, and always a 404', async () => {
  server['/api/v2/mountains'] = () => new Response(null, { status: 503 });
  expect((await get('/api/v2/mountains'))!.status).toBe(503);
  server['/api/v2/mountains/alta'] = () => Response.json({});
  await get('/api/v2/mountains/alta');
  server['/api/v2/mountains/alta'] = () => new Response(null, { status: 404 });
  expect((await get('/api/v2/mountains/alta'))!.status).toBe(404);
});

it('leaves member data and writes to the browser', async () => {
  expect(await get('/api/me')).toBeUndefined();
  expect(await get('/api/ski-days')).toBeUndefined();
  expect(await get('/api/v2/mountains', { method: 'POST' })).toBeUndefined();
  expect(await open('/api/v2/mountains/alta/x')).toBeUndefined();
});

it('starts offline on any page after the first visit', async () => {
  await dispatch('install');
  online = false;
  expect(await (await open('/m/alta'))!.text()).toContain('/assets/one.js');
  expect(await (await get('/assets/one.js'))!.text()).toBe('text/javascript');
});

it('loads the new build after a deploy and drops the old files', async () => {
  await dispatch('install');
  deploy('two');
  expect(await (await open('/'))!.text()).toContain('/assets/two.js');
  expect(stores.get('shell-v4')!.paths()).toEqual(['/', '/assets/two.css', '/assets/two.js']);
});

it('keeps the old offline copy when a new file is missing', async () => {
  await dispatch('install');
  deploy('two');
  delete server['/assets/two.css'];
  await open('/');
  online = false;
  expect(await (await open('/'))!.text()).toContain('/assets/one.js');
  expect((await get('/assets/one.css'))!.headers.get('content-type')).toBe('text/css');
});

it('installs without a network and removes caches from older versions', async () => {
  online = false;
  await dispatch('install');
  stores.set('shell-v0', new FakeCache());
  await dispatch('activate');
  expect([...stores.keys()]).not.toContain('shell-v0');
});
