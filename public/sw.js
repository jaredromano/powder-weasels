// Push notifications, plus an offline copy of the app and the last forecasts.
// Raise the version to throw away what older workers cached.
const VERSION = 'v4';
const SHELL = `shell-${VERSION}`;
const FORECASTS = `forecasts-${VERSION}`;

// With one bar on a chairlift, a saved forecast now beats a fresh one later.
const SLOW_MS = 5000;

const FORECAST_PATH = /^\/api\/v\d+\/mountains(\/[a-z0-9-]+)?$/;

self.addEventListener('install', (event) => {
  self.skipWaiting();
  // Push matters more than offline use, so a failed copy doesn't stop the install.
  event.waitUntil(
    fetch('/', { cache: 'no-cache' })
      .then((response) => (isType(response, 'text/html') ? saveShell(response) : undefined))
      .catch((error) => console.warn('offline copy failed', error)),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(names.filter((name) => name !== SHELL && name !== FORECASTS).map((name) => caches.delete(name)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;

  if (FORECAST_PATH.test(url.pathname)) {
    event.respondWith(
      networkFirst(event, FORECASTS, url.pathname, 'application/json', (copy) => saveForecast(url.pathname, copy)),
    );
  } else if (request.mode === 'navigate' && !url.pathname.startsWith('/api/')) {
    event.respondWith(networkFirst(event, SHELL, '/', 'text/html', saveShell));
  } else if (url.pathname.startsWith('/assets/')) {
    // Built file names contain a hash, so a cached one can't be out of date.
    event.respondWith(caches.match(url.pathname, { cacheName: SHELL }).then((cached) => cached ?? fetch(request)));
  }
});

async function networkFirst(event, cacheName, key, type, save) {
  const network = fetch(event.request).then((response) => {
    if (isType(response, type)) {
      event.waitUntil(save(response.clone()).catch((error) => console.warn('offline copy failed', error)));
    }
    return response;
  });
  // Keeps a slow answer coming in, so the copy is fresh next time.
  event.waitUntil(network.catch(() => {}));

  const saved = () => caches.match(key, { cacheName });
  const slow = new Promise((resolve) => setTimeout(resolve, SLOW_MS)).then(saved);
  try {
    const response = (await Promise.race([network, slow])) ?? (await network);
    if (isType(response, type) || response.status === 404) return response;
    return (await saved()) ?? response;
  } catch (error) {
    const copy = await saved();
    if (copy) return copy;
    throw error;
  }
}

function isType(response, type) {
  return response.ok && (response.headers.get('content-type') ?? '').includes(type);
}

async function saveForecast(path, response) {
  const headers = { 'content-type': 'application/json', 'x-saved-at': new Date().toISOString() };
  const cache = await caches.open(FORECASTS);
  await cache.put(path, new Response(await response.text(), { headers }));
}

/** Replaces the saved page only once all the files it needs are saved too, so an offline start never mixes versions. */
async function saveShell(response) {
  const html = await response.text();
  const files = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((match) => match[1]);
  const cache = await caches.open(SHELL);
  await Promise.all(
    files.map(async (path) => {
      if (await cache.match(path)) return;
      const file = await fetch(path);
      // A missing file is answered with the app's HTML page and status 200.
      if (!file.ok || isType(file, 'text/html')) throw new Error(`${path} is not available`);
      await cache.put(path, file);
    }),
  );
  await cache.put('/', new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } }));
  for (const request of await cache.keys()) {
    const { pathname } = new URL(request.url);
    if (pathname !== '/' && !files.includes(pathname)) await cache.delete(request);
  }
}

self.addEventListener('push', (event) => {
  const { title, body, tag, url } = readPush(event.data);
  // Every push must show something: iPhones cancel the subscription otherwise.
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      tag,
      renotify: true,
      icon: '/weasel-192.png',
      badge: '/badge-96.png',
      data: { url },
    }),
  );
});

function readPush(data) {
  let payload;
  try {
    payload = data?.json();
  } catch {
    // Falls through to the generic text.
  }
  const text = (value) => (typeof value === 'string' && value.trim() !== '' ? value : null);
  const title = text(payload?.title);
  const body = text(payload?.body);
  if (!title || !body) {
    return { title: 'Powder Weasels', body: 'Open the app for the latest forecast.', tag: 'general', url: '/' };
  }
  return { title, body, tag: text(payload.tag) ?? 'general', url: text(payload.url) ?? '/' };
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(openPage(event.notification.data?.url));
});

async function openPage(path) {
  const url = ownUrl(path);
  const windows = await self.clients.matchAll({ type: 'window' });
  if (windows[0]) {
    // Always navigates: client.url is the address the page was loaded with, not the one it shows now.
    const client = await windows[0].focus();
    return client.navigate(url);
  }
  return self.clients.openWindow(url);
}

/** Anything that isn't a page of this app becomes the home page. */
function ownUrl(path) {
  const home = `${self.location.origin}/`;
  try {
    const url = new URL(typeof path === 'string' ? path : '/', home);
    return url.origin === self.location.origin ? url.href : home;
  } catch {
    return home;
  }
}
