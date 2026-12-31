import { env } from 'cloudflare:workers';
import type { Env } from '../../src/worker/env.ts';
import type { StoredForecast } from '../../src/worker/lib/forecast-store.ts';
import type { ModelId, PushPayload } from '../../src/shared/types.ts';

// The example key pairs published in RFC 8291.
export const SENDER = {
  publicKey: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  privateKey: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
};
export const RECEIVER = {
  p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  privateKey: 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
};

export const pushEnv: Env = {
  ...env,
  VAPID_PUBLIC_KEY: SENDER.publicKey,
  VAPID_PRIVATE_KEY: SENDER.privateKey,
  VAPID_SUBJECT: 'https://example.test',
};

export function bytes(base64url: string): Uint8Array {
  return Uint8Array.from(atob(base64url.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
}

export function base64url(data: Uint8Array): string {
  return btoa(String.fromCharCode(...data)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

export function importPrivate(publicKey: string, privateKey: string, name: 'ECDH' | 'ECDSA'): Promise<CryptoKey> {
  const point = bytes(publicKey);
  const jwk = { kty: 'EC', crv: 'P-256', x: base64url(point.slice(1, 33)), y: base64url(point.slice(33)), d: privateKey };
  return crypto.subtle.importKey('jwk', jwk, { name, namedCurve: 'P-256' }, true, [name === 'ECDH' ? 'deriveBits' : 'sign']);
}

async function hmac(key: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const hmacKey = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', hmacKey, data));
}

/** What a browser does with a push body. Written from the RFC with plain HMAC, sharing no code with push.ts. */
export async function decryptPush(body: Uint8Array): Promise<string> {
  const text = (value: string) => new TextEncoder().encode(value);
  const join = (...parts: Uint8Array[]) => new Uint8Array(parts.flatMap((p) => [...p]));
  const salt = body.slice(0, 16);
  const senderPublic = body.slice(21, 21 + body[20]!);
  const senderKey = await crypto.subtle.importKey('raw', senderPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const receiverKey = await importPrivate(RECEIVER.p256dh, RECEIVER.privateKey, 'ECDH');
  const ecdh = { name: 'ECDH', public: senderKey } as unknown as SubtleCryptoDeriveKeyAlgorithm;
  const secret = new Uint8Array(await crypto.subtle.deriveBits(ecdh, receiverKey, 256));

  const one = new Uint8Array([1]);
  const prkKey = await hmac(bytes(RECEIVER.auth), secret);
  const ikm = await hmac(prkKey, join(text('WebPush: info\0'), bytes(RECEIVER.p256dh), senderPublic, one));
  const prk = await hmac(salt, ikm);
  const key = (await hmac(prk, join(text('Content-Encoding: aes128gcm\0'), one))).slice(0, 16);
  const iv = (await hmac(prk, join(text('Content-Encoding: nonce\0'), one))).slice(0, 12);

  const aes = await crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['decrypt']);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, aes, body.slice(21 + body[20]!)));
  if (plain.at(-1) !== 2) throw new Error('bad padding delimiter');
  return new TextDecoder().decode(plain.slice(0, -1));
}

export interface SentPush {
  endpoint: string;
  payload: PushPayload;
}

export async function readPush(input: RequestInfo | URL, init?: RequestInit): Promise<SentPush> {
  const body = init!.body as Uint8Array;
  return { endpoint: String(input), payload: JSON.parse(await decryptPush(body)) as PushPayload };
}

export async function clearDb(): Promise<void> {
  await env.DB.batch(['members', 'forecasts', 'digests'].map((table) => env.DB.prepare(`DELETE FROM ${table}`)));
}

export async function addMember(id: string, options: { timezone?: string; digest?: boolean; devices?: string[] } = {}) {
  const { timezone = 'America/Denver', digest = false, devices = [id] } = options;
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO members (id, display_name, token_hash, timezone, digest_enabled, created_at) VALUES (?, ?, ?, ?, ?, 0)`,
    ).bind(id, `name-${id}`, `hash-${id}`, timezone, digest ? 1 : 0),
    ...devices.map((device) =>
      env.DB.prepare('INSERT INTO push_subscriptions (id, member_id, endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?, 0)').bind(
        device,
        id,
        endpointFor(device),
        RECEIVER.p256dh,
        RECEIVER.auth,
      ),
    ),
  ]);
}

export const endpointFor = (device: string) => `https://web.push.apple.com/${device}`;

export async function follow(memberId: string, mountainId: string, thresholdIn = 6, windowHours = 48, band = 'summit') {
  await env.DB.prepare('INSERT INTO follows VALUES (?, ?, ?, ?, ?)').bind(memberId, mountainId, thresholdIn, windowHours, band).run();
}

/** A forecast whose total over the first `overHours` hours from `now` is the given amount per model, then no snow. */
export async function setForecast(
  mountainId: string,
  now: number,
  totals: Record<ModelId, number | null>,
  { overHours = 24, fetchedAt = now }: { overHours?: number; fetchedAt?: number } = {},
) {
  const hours = 168;
  const perModel = <T>(value: (model: ModelId) => T) => ({ gfs: value('gfs'), ecmwf: value('ecmwf'), gem: value('gem') });
  const flat = (value: number) => perModel(() => Array<number>(hours).fill(value));
  const summit = perModel((model) =>
    Array.from({ length: hours }, (_, i) => (totals[model] === null ? null : i < overHours ? totals[model]! / overHours : 0)),
  );
  const data: StoredForecast = {
    startHour: now,
    snowIn: { base: flat(0), mid: flat(0), summit },
    summitTempF: flat(20),
    summitWindMph: flat(15),
    freezingLevelFt: Array<number>(hours).fill(5000),
  };
  await env.DB.prepare('INSERT OR REPLACE INTO forecasts VALUES (?, ?, ?, ?)').bind(mountainId, fetchedAt, fetchedAt, JSON.stringify(data)).run();
}
