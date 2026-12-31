import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { AppEnv } from '../env.ts';
import { fail } from './http.ts';

export interface SessionMember {
  id: string;
  timezone: string;
  adminHash: string | null;
}
export type MemberEnv = AppEnv & { Variables: { member: SessionMember } };

const COOKIE = 'pp_session';
const COOKIE_OPTIONS = { path: '/', httpOnly: true, secure: true, sameSite: 'Lax' } as const;
const COOKIE_MAX_AGE = 400 * 24 * 3600; // the longest browsers accept

const encoder = new TextEncoder();
const toHex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

async function sha256(text: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(text)));
}

export async function hmacHex(key: string, text: string): Promise<string> {
  const cryptoKey = await crypto.subtle.importKey('raw', encoder.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return toHex(new Uint8Array(await crypto.subtle.sign('HMAC', cryptoKey, encoder.encode(text))));
}

/** Compares digests, so neither the content nor the length of the secret leaks through timing. */
export async function secretsMatch(a: string, b: string): Promise<boolean> {
  const [hashA, hashB] = await Promise.all([sha256(a), sha256(b)]);
  return crypto.subtle.timingSafeEqual(hashA, hashB);
}

export async function newSessionToken(): Promise<{ token: string; tokenHash: string }> {
  const token = toHex(crypto.getRandomValues(new Uint8Array(32)));
  return { token, tokenHash: toHex(await sha256(token)) };
}

export function setSessionCookie(c: Context, token: string) {
  setCookie(c, COOKIE, token, { ...COOKIE_OPTIONS, maxAge: COOKIE_MAX_AGE });
}

export function clearSessionCookie(c: Context) {
  deleteCookie(c, COOKIE, COOKIE_OPTIONS);
}

export function unauthenticated(c: Context) {
  return fail(c, 401, 'unauthenticated', 'Join with the invite code first.');
}

export async function sessionMember(c: Context<MemberEnv>): Promise<SessionMember | null> {
  const token = getCookie(c, COOKIE);
  if (!token) return null;
  return c.env.DB.prepare('SELECT id, timezone, admin_hash AS adminHash FROM members WHERE token_hash = ?')
    .bind(toHex(await sha256(token)))
    .first<SessionMember>();
}

export const requireMember: MiddlewareHandler<MemberEnv> = async (c, next) => {
  const member = await sessionMember(c);
  if (!member) return unauthenticated(c);
  c.set('member', member);
  await next();
};

export const adminHash = (adminCode: string, memberId: string) => hmacHex(adminCode, memberId);

export async function isAdmin(c: Context<MemberEnv>): Promise<boolean> {
  const { id, adminHash: stored } = c.var.member;
  const adminCode = c.env.ADMIN_CODE;
  return !!adminCode && stored !== null && stored === (await adminHash(adminCode, id));
}

export const requireAdmin: MiddlewareHandler<MemberEnv> = async (c, next) => {
  if (!(await isAdmin(c))) return fail(c, 403, 'not_admin', 'Enter the admin code first.');
  await next();
};

const LOOPBACK = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

export const requireSameOrigin: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
    const origin = c.req.header('origin') ?? '';
    const self = new URL(c.req.url).origin;
    // In local dev the page is on Vite's port and the API on wrangler's.
    const localDev = LOOPBACK.test(self) && LOOPBACK.test(origin);
    if (origin !== self && !localDev) return fail(c, 403, 'bad_origin', 'Request came from another site.');
  }
  await next();
};
