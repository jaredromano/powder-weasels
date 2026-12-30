import type { PushPayload } from '../../shared/types.ts';
import type { Env } from '../env.ts';

export interface PushTarget {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}
export type PushResult = 'sent' | 'gone' | 'failed';

export interface PushMessage {
  targets: PushTarget[];
  payload: PushPayload;
  ttlSeconds: number;
}

/**
 * Counted per device. Low because encryption is slow and the free plan allows about 10 ms of CPU per run.
 * Not below 5: a member can have 5 devices, and a message that doesn't fit is never sent.
 */
export const MAX_SENDS_PER_RUN = 8;

const CONCURRENT_SENDS = 6; // Workers queues further connections, which would eat into the timeout
const SEND_TIMEOUT_MS = 8_000;
const JWT_LIFETIME_S = 12 * 3600; // push services reject more than 24 h
const RECORD_SIZE = 4096;

/** True only for https endpoints on known browser push services. */
export function isAllowedPushEndpoint(endpoint: string): boolean {
  if (!URL.canParse(endpoint)) return false;
  const url = new URL(endpoint);
  if (url.protocol !== 'https:' || url.port || url.username || url.password) return false;
  return (
    url.hostname === 'fcm.googleapis.com' ||
    ['.push.apple.com', '.push.services.mozilla.com', '.notify.windows.com'].some((suffix) => url.hostname.endsWith(suffix))
  );
}

/** Encrypts and sends one notification. Deletes the subscription row when the service says it is gone. */
export async function sendPush(env: Env, target: PushTarget, payload: PushPayload, ttlSeconds: number): Promise<PushResult> {
  try {
    if (!isAllowedPushEndpoint(target.endpoint)) throw new Error('endpoint is not a known push service');
    const authorization = await vapidAuthorization(env, new URL(target.endpoint).origin);
    const body = await encryptPayload(new TextEncoder().encode(JSON.stringify(payload)), target);
    const res = await fetch(target.endpoint, {
      method: 'POST',
      headers: {
        Authorization: authorization,
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        TTL: String(ttlSeconds),
        Urgency: 'high',
      },
      body,
      redirect: 'manual',
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    if (res.ok) {
      await res.body?.cancel();
      return 'sent';
    }
    if (res.status === 404 || res.status === 410) {
      await res.body?.cancel();
      await env.DB.prepare('DELETE FROM push_subscriptions WHERE id = ?').bind(target.id).run();
      return 'gone';
    }
    console.error('push rejected', target.id, res.status, (await res.text()).slice(0, 200));
    return 'failed';
  } catch (err) {
    console.error('push failed', target.id, err);
    return 'failed';
  }
}

/** Every member's devices, by member id. */
export async function loadPushTargets(env: Env): Promise<Map<string, PushTarget[]>> {
  const { results } = await env.DB.prepare('SELECT member_id, id, endpoint, p256dh, auth FROM push_subscriptions').all<
    PushTarget & { member_id: string }
  >();
  const byMember = new Map<string, PushTarget[]>();
  for (const { member_id, ...target } of results) {
    byMember.set(member_id, [...(byMember.get(member_id) ?? []), target]);
  }
  return byMember;
}

/**
 * Sends the messages that fit in one run. Calls `record` after each small group with the messages that just reached
 * their first device, so a run cut off by the CPU limit doesn't repeat everything next time.
 */
export async function sendMessages<T extends PushMessage>(
  env: Env,
  messages: T[],
  record: (reached: T[]) => Promise<void>,
): Promise<void> {
  // A random start keeps devices that always fail from starving the rest when there are more than fit.
  const start = Math.floor(Math.random() * messages.length);
  const sends: { message: T; target: PushTarget }[] = [];
  for (const message of [...messages.slice(start), ...messages.slice(0, start)]) {
    if (sends.length + message.targets.length > MAX_SENDS_PER_RUN) continue;
    sends.push(...message.targets.map((target) => ({ message, target })));
  }

  const recorded = new Set<T>();
  for (let i = 0; i < sends.length; i += CONCURRENT_SENDS) {
    const reached = new Set<T>();
    await Promise.all(
      sends.slice(i, i + CONCURRENT_SENDS).map(async ({ message, target }) => {
        const result = await sendPush(env, target, message.payload, message.ttlSeconds);
        if (result === 'sent' && !recorded.has(message)) reached.add(message);
      }),
    );
    if (reached.size > 0) await record([...reached]);
    for (const message of reached) recorded.add(message);
  }
}

/** RFC 8291. The salt and sender keys are parameters only so tests can use the RFC's example. */
export async function encryptPayload(
  plaintext: Uint8Array,
  { p256dh, auth }: Pick<PushTarget, 'p256dh' | 'auth'>,
  salt: Uint8Array = crypto.getRandomValues(new Uint8Array(16)),
  senderKeys?: CryptoKeyPair,
): Promise<Uint8Array> {
  const receiverPublic = fromBase64Url(p256dh);
  const receiverKey = await crypto.subtle.importKey('raw', receiverPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const sender = senderKeys ?? ((await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair);
  const senderPublic = new Uint8Array((await crypto.subtle.exportKey('raw', sender.publicKey)) as ArrayBuffer);
  // workers-types names this field `$public`; the runtime wants `public`.
  const ecdh = { name: 'ECDH', public: receiverKey } as unknown as SubtleCryptoDeriveKeyAlgorithm;
  const sharedSecret = new Uint8Array(await crypto.subtle.deriveBits(ecdh, sender.privateKey, 256));

  const keyInfo = concat(utf8('WebPush: info\0'), receiverPublic, senderPublic);
  const ikm = await hkdf(fromBase64Url(auth), sharedSecret, keyInfo, 32);
  const contentKey = await hkdf(salt, ikm, utf8('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, utf8('Content-Encoding: nonce\0'), 12);

  const aesKey = await crypto.subtle.importKey('raw', contentKey, 'AES-GCM', false, ['encrypt']);
  const lastRecord = concat(plaintext, new Uint8Array([2]));
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aesKey, lastRecord));

  const recordSize = new Uint8Array(4);
  new DataView(recordSize.buffer).setUint32(0, RECORD_SIZE);
  return concat(salt, recordSize, new Uint8Array([senderPublic.length]), senderPublic, ciphertext);
}

// Signing costs CPU, which is scarce on the free plan, and a token is good for every push to one service.
const authorizations = new Map<string, { value: string; exp: number }>();

async function vapidAuthorization(env: Env, audience: string): Promise<string> {
  const { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey, VAPID_SUBJECT: subject } = env;
  if (!publicKey || !privateKey) throw new Error('VAPID keys are not set');
  // Apple answers 403 to every push when this is malformed.
  if (!subject || !/^(mailto:|https:\/\/)[^\s<>]+$/.test(subject)) throw new Error('VAPID_SUBJECT must be a mailto: or https: URL');

  const cacheKey = [audience, subject, publicKey].join(' ');
  const now = Math.floor(Date.now() / 1000);
  const cached = authorizations.get(cacheKey);
  if (cached && cached.exp - now > 3600) return cached.value;

  const point = fromBase64Url(publicKey);
  const signingKey = await crypto.subtle.importKey(
    'jwk',
    { kty: 'EC', crv: 'P-256', x: toBase64Url(point.slice(1, 33)), y: toBase64Url(point.slice(33)), d: privateKey },
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  const exp = now + JWT_LIFETIME_S;
  const encodeJson = (value: object) => toBase64Url(utf8(JSON.stringify(value)));
  const unsigned = `${encodeJson({ typ: 'JWT', alg: 'ES256' })}.${encodeJson({ aud: audience, exp, sub: subject })}`;
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, signingKey, utf8(unsigned));
  const value = `vapid t=${unsigned}.${toBase64Url(new Uint8Array(signature))}, k=${publicKey}`;
  authorizations.set(cacheKey, { value, exp });
  return value;
}

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, bytes: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, bytes * 8));
}

const utf8 = (text: string) => new TextEncoder().encode(text);

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function toBase64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

function fromBase64Url(text: string): Uint8Array {
  const binary = atob(text.replaceAll('-', '+').replaceAll('_', '/'));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}
