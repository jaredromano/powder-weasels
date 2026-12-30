import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { encryptPayload, isAllowedPushEndpoint, sendPush, type PushTarget } from '../../src/worker/lib/push.ts';
import { addMember, base64url, bytes, clearDb, decryptPush, endpointFor, importPrivate, pushEnv, RECEIVER, SENDER } from './push-helpers.ts';

const target: PushTarget = { id: 'phone', endpoint: endpointFor('phone'), p256dh: RECEIVER.p256dh, auth: RECEIVER.auth };
const payload = { title: 'Snow alert: Snowbird', body: '10" at the summit ❄', url: '/m/snowbird', tag: 'storm-snowbird' };
const fetchMock = vi.fn<typeof fetch>();

beforeEach(async () => {
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  await clearDb();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  fetchMock.mockReset();
});

it('produces the RFC 8291 example message', async () => {
  const keys = {
    privateKey: await importPrivate(SENDER.publicKey, SENDER.privateKey, 'ECDH'),
    publicKey: await crypto.subtle.importKey('raw', bytes(SENDER.publicKey), { name: 'ECDH', namedCurve: 'P-256' }, true, []),
  };
  const plaintext = new TextEncoder().encode('When I grow up, I want to be a watermelon');
  const message = await encryptPayload(plaintext, target, bytes('DGv6ra1nlYgDCS1FRnbzlw'), keys);
  expect(base64url(message)).toBe(
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
  );
});

it('sends a message the receiver can decrypt, with fresh keys each time', async () => {
  fetchMock.mockImplementation(async () => new Response(null, { status: 201 }));
  expect(await sendPush(pushEnv, target, payload, 3600)).toBe('sent');
  expect(await sendPush(pushEnv, target, payload, 3600)).toBe('sent');

  const [first, second] = fetchMock.mock.calls.map(([, init]) => init!.body as Uint8Array);
  expect(JSON.parse(await decryptPush(first!))).toEqual(payload);
  expect(first!.slice(0, 86)).not.toEqual(second!.slice(0, 86));

  const [url, init] = fetchMock.mock.calls[0]!;
  expect(url).toBe(target.endpoint);
  expect(init).toMatchObject({ method: 'POST', redirect: 'manual' });
  expect(init!.signal).toBeInstanceOf(AbortSignal);
  expect(new Headers(init!.headers)).toSatisfy(
    (h: Headers) => h.get('ttl') === '3600' && h.get('urgency') === 'high' && h.get('content-encoding') === 'aes128gcm',
  );
});

it('signs a valid VAPID token for the push service', async () => {
  fetchMock.mockImplementation(async () => new Response(null, { status: 201 }));
  await sendPush(pushEnv, target, payload, 60);
  const authorization = new Headers(fetchMock.mock.calls[0]![1]!.headers).get('authorization')!;
  const [, header, claims, signature, key] = /^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/.exec(authorization)!;

  expect(key).toBe(SENDER.publicKey);
  const publicKey = await crypto.subtle.importKey('raw', bytes(key!), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  const signed = new TextEncoder().encode(`${header}.${claims}`);
  expect(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, publicKey, bytes(signature!), signed)).toBe(true);

  const decode = (part: string) => JSON.parse(new TextDecoder().decode(bytes(part))) as Record<string, unknown>;
  expect(decode(header!)).toEqual({ typ: 'JWT', alg: 'ES256' });
  const { aud, exp, sub } = decode(claims!) as { aud: string; exp: number; sub: string };
  expect(aud).toBe('https://web.push.apple.com');
  expect(sub).toBe('https://example.test');
  expect(exp).toBeGreaterThan(Date.now() / 1000 + 3600);
  expect(exp).toBeLessThan(Date.now() / 1000 + 86400);
});

it.each([404, 410])('deletes only the subscription that answers %i', async (status) => {
  await addMember('sam', { devices: ['phone', 'tablet'] });
  fetchMock.mockResolvedValue(new Response(null, { status }));
  expect(await sendPush(pushEnv, target, payload, 60)).toBe('gone');
  const { results } = await env.DB.prepare('SELECT id FROM push_subscriptions').all();
  expect(results).toEqual([{ id: 'tablet' }]);
});

it.each([301, 403, 429, 500])('reports %i as failed and keeps the subscription', async (status) => {
  await addMember('sam', { devices: ['phone'] });
  fetchMock.mockResolvedValue(new Response('nope', { status, headers: { Location: 'https://evil.test/' } }));
  expect(await sendPush(pushEnv, target, payload, 60)).toBe('failed');
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM push_subscriptions').first('n')).toBe(1);
});

it('reports network errors and broken subscription keys as failed', async () => {
  fetchMock.mockRejectedValue(new DOMException('timed out', 'TimeoutError'));
  expect(await sendPush(pushEnv, target, payload, 60)).toBe('failed');
  expect(await sendPush(pushEnv, { ...target, p256dh: 'AAAA' }, payload, 60)).toBe('failed');
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it.each([
  ['missing keys', { VAPID_PRIVATE_KEY: undefined }],
  ['a malformed subject', { VAPID_SUBJECT: 'mailto: <someone@example.test>' }],
])('does not contact the push service with %s', async (_, override) => {
  expect(await sendPush({ ...pushEnv, ...override }, target, payload, 60)).toBe('failed');
  expect(fetchMock).not.toHaveBeenCalled();
});

it('allows only known push services over https', () => {
  for (const url of [
    'https://fcm.googleapis.com/fcm/send/abc',
    'https://web.push.apple.com/abc',
    'https://updates.push.services.mozilla.com/wpush/v2/abc',
    'https://wns2-by3p.notify.windows.com/w/?token=abc',
  ]) {
    expect(isAllowedPushEndpoint(url), url).toBe(true);
  }
  for (const url of [
    'http://fcm.googleapis.com/abc',
    'https://fcm.googleapis.com:8443/abc',
    'https://user@fcm.googleapis.com/abc',
    'https://fcm.googleapis.com.evil.test/abc',
    'https://evilpush.apple.com/abc',
    'https://evil.test/#.push.apple.com',
    'https://localhost/abc',
    'not a url',
    '',
  ]) {
    expect(isAllowedPushEndpoint(url), url).toBe(false);
  }
});
