import { createExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { expect } from 'vitest';
import type { Me } from '../../src/shared/types.ts';
import type { Env } from '../../src/worker/env.ts';
import worker from '../../src/worker/index.ts';

export const ORIGIN = 'https://app.test';

export interface CallOptions {
  body?: unknown;
  cookie?: string;
  origin?: string | null;
  ip?: string;
  base?: string;
  env?: Partial<Env>;
}

export async function call(method: string, path: string, options: CallOptions = {}): Promise<Response> {
  const headers = new Headers({ 'cf-connecting-ip': options.ip ?? '203.0.113.1' });
  const origin = options.origin === undefined ? ORIGIN : options.origin;
  if (origin) headers.set('origin', origin);
  if (options.cookie) headers.set('cookie', options.cookie);
  const body = typeof options.body === 'string' ? options.body : JSON.stringify(options.body);
  const request = new Request(`${options.base ?? ORIGIN}/api${path}`, { method, headers, body });
  return worker.fetch(request, { ...env, ...options.env }, createExecutionContext());
}

export async function join(displayName: string, timezone = 'America/Denver'): Promise<{ me: Me; cookie: string }> {
  const res = await call('POST', '/join', { body: { inviteCode: 'test-invite', displayName, timezone } });
  expect(res.status).toBe(201);
  return { me: await res.json<Me>(), cookie: res.headers.get('set-cookie')!.split(';')[0]! };
}

export async function expectError(res: Response, status: number, code: string) {
  expect({ status: res.status, body: await res.json() }).toEqual({
    status,
    body: { error: { code, message: expect.any(String) } },
  });
}

export async function resetMembers() {
  await env.DB.batch([env.DB.prepare('DELETE FROM members'), env.DB.prepare('DELETE FROM join_attempts')]);
}
