import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SkiDay } from '../../src/shared/types.ts';
import { call, expectError, join, resetMembers } from './member-client.ts';

beforeEach(async () => {
  await resetMembers();
  // Still 28 December in Denver, already the 29th in UTC.
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-29T03:00:00Z') });
});
afterEach(() => vi.useRealTimers());

it('lists who is in, and lets members change only their own days', async () => {
  const bo = await join('bo');
  const ana = await join('Ana');
  const person = ({ me }: typeof ana) => ({ id: me.id, displayName: me.displayName });
  const path = '/ski-days/snowbird/2026-12-30';

  await call('PUT', path, { cookie: bo.cookie });
  await call('PUT', path, { cookie: ana.cookie });
  const again = await call('PUT', path, { cookie: ana.cookie });
  const both: SkiDay = { mountainId: 'snowbird', date: '2026-12-30', people: [person(ana), person(bo)] };
  expect(await again.json()).toEqual(both);

  await call('PUT', '/ski-days/snowbird/2026-12-29', { cookie: bo.cookie });
  const list = await call('GET', '/ski-days', { cookie: ana.cookie });
  expect(await list.json()).toEqual([{ mountainId: 'snowbird', date: '2026-12-29', people: [person(bo)] }, both]);

  const removed = await call('DELETE', path, { cookie: ana.cookie });
  expect(await removed.json()).toEqual({ ...both, people: [person(bo)] });
});

it("lists from today to 14 days ahead in the member's timezone", async () => {
  const denver = await join('Ana', 'America/Denver');
  const tokyo = await join('Bo', 'Asia/Tokyo');
  for (const date of ['2026-12-28', '2026-12-29', '2027-01-11', '2027-01-12', '2027-01-13']) {
    expect((await call('PUT', `/ski-days/snowbird/${date}`, { cookie: denver.cookie })).status).toBe(200);
  }
  const dates = async (cookie: string) =>
    (await (await call('GET', '/ski-days', { cookie })).json<SkiDay[]>()).map((d) => d.date);
  expect(await dates(denver.cookie)).toEqual(['2026-12-28', '2026-12-29', '2027-01-11']);
  expect(await dates(tokyo.cookie)).toEqual(['2026-12-29', '2027-01-11', '2027-01-12']);
});

it('accepts dates from UTC yesterday to 15 days ahead', async () => {
  const { cookie } = await join('Ana');
  for (const date of ['2026-12-28', '2027-01-13']) {
    expect((await call('PUT', `/ski-days/snowbird/${date}`, { cookie })).status).toBe(200);
  }
  for (const date of ['2026-12-27', '2027-01-14', '2026-12-32', '2026-12-3', 'tomorrow']) {
    await expectError(await call('PUT', `/ski-days/snowbird/${date}`, { cookie }), 400, 'invalid');
    await expectError(await call('DELETE', `/ski-days/snowbird/${date}`, { cookie }), 400, 'invalid');
  }
});

it('rejects unknown mountains', async () => {
  const { cookie } = await join('Ana');
  await expectError(await call('PUT', '/ski-days/nowhere/2026-12-29', { cookie }), 404, 'not_found');
});
