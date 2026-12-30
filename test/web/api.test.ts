import { afterEach, expect, it, vi } from 'vitest';
import { request } from '../../src/web/lib/api.ts';

const stubFetch = (impl: () => Promise<Response>) => {
  const fetch = vi.fn(impl);
  vi.stubGlobal('fetch', fetch);
  return fetch;
};
afterEach(() => vi.unstubAllGlobals());

it('sends JSON and returns the body', async () => {
  const fetch = stubFetch(async () => Response.json({ id: 'm1' }));
  await expect(request('PATCH', '/me', { digestEnabled: true })).resolves.toEqual({ id: 'm1' });
  expect(fetch).toHaveBeenCalledWith(
    '/api/me',
    expect.objectContaining({
      method: 'PATCH',
      body: '{"digestEnabled":true}',
      headers: { 'content-type': 'application/json' },
    }),
  );
});

it('resolves to undefined for 204', async () => {
  stubFetch(async () => new Response(null, { status: 204 }));
  await expect(request('DELETE', '/me')).resolves.toBeUndefined();
});

it("rejects with the API's code and message", async () => {
  stubFetch(async () => Response.json({ error: { code: 'bad_code', message: 'Wrong code.' } }, { status: 403 }));
  await expect(request('POST', '/join', {})).rejects.toMatchObject({ status: 403, code: 'bad_code', message: 'Wrong code.' });
});

it('rejects as a network failure when nothing answers', async () => {
  stubFetch(async () => Promise.reject(new TypeError('Failed to fetch')));
  await expect(request('GET', '/mountains')).rejects.toMatchObject({ status: 0, code: 'network' });
});

it('rejects an HTML page instead of treating it as data', async () => {
  stubFetch(async () => new Response('<!doctype html>'));
  await expect(request('GET', '/mountains')).rejects.toMatchObject({ code: 'bad_response' });
});
