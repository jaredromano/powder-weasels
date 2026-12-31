import { Hono } from 'hono';
import { z } from 'zod';
import type { MemberInfo } from '../../shared/types.ts';
import { adminHash, requireAdmin, requireMember, requireSameOrigin, type MemberEnv } from '../lib/auth.ts';
import { refuseCode } from '../lib/code-attempts.ts';
import { fail, readBody } from '../lib/http.ts';
import { writeAndReturnMe } from './members.ts';

const NEEDS_CODE = 'Enter the admin code.';
const adminBody = z.object({ adminCode: z.string(NEEDS_CODE).trim().min(1, NEEDS_CODE).max(200) });

export const adminRoutes = new Hono<MemberEnv>();

adminRoutes.use('/admin/*', requireSameOrigin, requireMember);
adminRoutes.use('/admin/members/*', requireAdmin);

adminRoutes.post('/admin', async (c) => {
  const adminCode = c.env.ADMIN_CODE;
  if (!adminCode) return fail(c, 503, 'admin_closed', "Managing members isn't set up on the server yet.");
  const body = await readBody(c, adminBody);
  if (body instanceof Response) return body;
  const refusal = await refuseCode(c, adminCode, body.adminCode, "That admin code isn't right.");
  if (refusal) return refusal;

  const { id, timezone } = c.var.member;
  const hash = await adminHash(adminCode, id);
  c.set('member', { id, timezone, adminHash: hash });
  return writeAndReturnMe(c, c.env.DB.prepare('UPDATE members SET admin_hash = ? WHERE id = ?').bind(hash, id));
});

adminRoutes.get('/admin/members', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT id, display_name, created_at,
       (SELECT COUNT(*) FROM push_subscriptions WHERE member_id = members.id) AS push_devices
     FROM members ORDER BY display_name COLLATE NOCASE, created_at, id`,
  ).all<{ id: string; display_name: string; created_at: number; push_devices: number }>();
  return c.json<MemberInfo[]>(
    results.map((row) => ({
      id: row.id,
      displayName: row.display_name,
      joinedAt: new Date(row.created_at * 1000).toISOString(),
      pushDevices: row.push_devices,
    })),
  );
});

adminRoutes.delete('/admin/members/:id', async (c) => {
  const id = c.req.param('id');
  if (id === c.var.member.id) return fail(c, 400, 'invalid', 'To remove yourself, leave in Settings.');
  // Foreign keys cascade to everything else the member has.
  await c.env.DB.prepare('DELETE FROM members WHERE id = ?').bind(id).run();
  return c.body(null, 204);
});
