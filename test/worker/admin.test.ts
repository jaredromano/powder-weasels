import { env } from 'cloudflare:workers';
import { beforeEach, expect, it } from 'vitest';
import type { Me, MemberInfo } from '../../src/shared/types.ts';
import { call, type CallOptions, expectError, join, resetMembers } from './member-client.ts';

const enter = (cookie: string, adminCode = 'test-admin', options: CallOptions = {}) =>
  call('POST', '/admin', { cookie, body: { adminCode }, ...options });

async function joinAdmin(name: string) {
  const member = await join(name);
  const res = await enter(member.cookie);
  expect(res.status).toBe(200);
  expect((await res.json<Me>()).admin).toBe(true);
  return member;
}

const names = async (cookie: string) =>
  (await (await call('GET', '/admin/members', { cookie })).json<MemberInfo[]>()).map((m) => m.displayName);

beforeEach(resetMembers);

it('lists members only to those who entered the admin code', async () => {
  const ana = await join('Ana');
  expect(ana.me.admin).toBe(false);
  await expectError(await call('GET', '/admin/members', { cookie: ana.cookie }), 403, 'not_admin');
  await expectError(await enter(ana.cookie, 'test-invite'), 403, 'bad_code');
  await expectError(await call('GET', '/admin/members', { cookie: ana.cookie }), 403, 'not_admin');

  const bo = await joinAdmin('bo');
  const res = await call('GET', '/admin/members', { cookie: bo.cookie });
  expect(await res.json()).toEqual([
    { id: ana.me.id, displayName: 'Ana', joinedAt: expect.stringMatching(/^\d{4}-.*Z$/), pushDevices: 0 },
    { id: bo.me.id, displayName: 'bo', joinedAt: expect.any(String), pushDevices: 0 },
  ]);
  expect((await (await call('GET', '/me', { cookie: bo.cookie })).json<Me>()).admin).toBe(true);
  expect((await (await call('GET', '/me', { cookie: ana.cookie })).json<Me>()).admin).toBe(false);
});

it('removes a member with everything they have, and nobody else', async () => {
  const ana = await joinAdmin('Ana');
  const bo = await join('Bo');
  const cy = await join('Cy');
  for (const { cookie } of [bo, cy]) {
    await call('PUT', '/me/follows/snowbird', { cookie, body: { thresholdIn: 6, windowHours: 48, band: 'summit' } });
  }
  await expectError(await call('DELETE', `/admin/members/${ana.me.id}`, { cookie: cy.cookie }), 403, 'not_admin');

  expect((await call('DELETE', `/admin/members/${bo.me.id}`, { cookie: ana.cookie })).status).toBe(204);
  expect((await call('DELETE', `/admin/members/${bo.me.id}`, { cookie: ana.cookie })).status).toBe(204);
  await expectError(await call('GET', '/me', { cookie: bo.cookie }), 401, 'unauthenticated');
  expect(await names(ana.cookie)).toEqual(['Ana', 'Cy']);
  const { results } = await env.DB.prepare('SELECT member_id FROM follows').all();
  expect(results).toEqual([{ member_id: cy.me.id }]);
});

it('does not let admins remove themselves by mistake', async () => {
  const ana = await joinAdmin('Ana');
  await expectError(await call('DELETE', `/admin/members/${ana.me.id}`, { cookie: ana.cookie }), 400, 'invalid');
  expect(await names(ana.cookie)).toEqual(['Ana']);
});

it('ends all admin access when the code changes or is unset', async () => {
  const { cookie } = await joinAdmin('Ana');
  for (const ADMIN_CODE of ['new-code', '', undefined]) {
    const changed = { cookie, env: { ADMIN_CODE } };
    await expectError(await call('GET', '/admin/members', changed), 403, 'not_admin');
    expect((await (await call('GET', '/me', changed)).json<Me>()).admin).toBe(false);
  }
  await expectError(await enter(cookie, 'test-admin', { env: { ADMIN_CODE: '' } }), 503, 'admin_closed');
});

it('limits wrong admin codes without closing the door to new members', async () => {
  const { cookie } = await join('Ana');
  for (let i = 0; i < 10; i++) await expectError(await enter(cookie, 'wrong'), 403, 'bad_code');
  await expectError(await enter(cookie), 429, 'too_many_attempts');
  await join('Bo');
});

it('needs a session and a same-origin request', async () => {
  const { me, cookie } = await joinAdmin('Ana');
  const routes = [['POST', '/admin'], ['GET', '/admin/members'], ['DELETE', `/admin/members/${me.id}`]] as const;
  for (const [method, path] of routes) {
    await expectError(await call(method, path), 401, 'unauthenticated');
    if (method !== 'GET') await expectError(await call(method, path, { cookie, origin: 'https://evil.test' }), 403, 'bad_origin');
  }
});
