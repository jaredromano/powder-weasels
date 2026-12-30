import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { MOUNTAINS_BY_ID } from '../../shared/mountains.ts';
import { BANDS, WINDOWS, type AppConfig, type Follow, type Me } from '../../shared/types.ts';
import {
  clearSessionCookie,
  hmacHex,
  newSessionToken,
  requireMember,
  requireSameOrigin,
  secretsMatch,
  sessionMember,
  setSessionCookie,
  unauthenticated,
  type MemberEnv,
} from '../lib/auth.ts';
import { fail } from '../lib/http.ts';
import { isAllowedPushEndpoint, sendPush, type PushTarget } from '../lib/push.ts';

const MAX_JOIN_ATTEMPTS = 10;
const MAX_DEVICES = 5;
const TEST_INTERVAL_SECONDS = 30;

const NAME_MESSAGE = 'Enter a name of 1 to 30 characters.';
const displayName = z
  .string(NAME_MESSAGE)
  .trim()
  .refine((s) => s !== '' && [...s].length <= 30 && !/[\p{Cc}\p{Cs}\p{Bidi_Control}]/u.test(s), NAME_MESSAGE);

const timezone = z.string().max(64).refine(isIanaTimezone, 'Unknown timezone.');
const endpoint = z.string().min(1).max(2048);

const joinBody = z.object({
  inviteCode: z.string('Enter the invite code.').trim().min(1, 'Enter the invite code.').max(200),
  displayName,
  timezone,
});
const patchBody = z.object({
  displayName: displayName.optional(),
  timezone: timezone.optional(),
  digestEnabled: z.boolean().optional(),
});
const followBody = z.object({
  thresholdIn: z.number().min(1).max(48),
  windowHours: z.literal(WINDOWS),
  band: z.enum(BANDS),
});
const subscriptionBody = z.object({
  endpoint: endpoint.refine(isAllowedPushEndpoint, 'Unsupported push service.'),
  // Unpadded base64url: a 65-byte uncompressed P-256 point and a 16-byte secret.
  keys: z.object({ p256dh: z.string().regex(/^B[\w-]{86}$/), auth: z.string().regex(/^[\w-]{22}$/) }),
});
const endpointBody = z.object({ endpoint });

export const memberRoutes = new Hono<MemberEnv>();

memberRoutes.get('/config', (c) => c.json<AppConfig>({ vapidPublicKey: c.env.VAPID_PUBLIC_KEY || null }));

memberRoutes.use('/join', requireSameOrigin);
memberRoutes.use('/me/*', requireSameOrigin, requireMember);

memberRoutes.post('/join', async (c) => {
  const inviteCode = c.env.INVITE_CODE;
  if (!inviteCode) return fail(c, 503, 'join_closed', 'Joining is closed right now.');
  const body = await readBody(c, joinBody);
  if (body instanceof Response) return body;

  // Joining from a second window must not replace the member, who could then never be removed.
  const member = await sessionMember(c);
  if (member) {
    c.set('member', member);
    return writeAndReturnMe(c);
  }

  const db = c.env.DB;
  const now = unixNow();
  const hour = Math.floor(now / 3600);
  const ipHash = await hmacHex(inviteCode, ipBucket(c.req.header('cf-connecting-ip') ?? 'unknown'));

  // Claim an attempt before checking the code, so parallel guesses can't pass the limit.
  const [, claimed] = await db.batch([
    db.prepare('DELETE FROM join_attempts WHERE hour < ?').bind(hour),
    db
      .prepare(
        `INSERT INTO join_attempts (ip_hash, hour, attempts) VALUES (?1, ?2, 1)
         ON CONFLICT (ip_hash, hour) DO UPDATE SET attempts = attempts + 1 WHERE attempts < ?3
         RETURNING attempts`,
      )
      .bind(ipHash, hour, MAX_JOIN_ATTEMPTS),
  ]);
  if (!claimed?.results.length) return fail(c, 429, 'too_many_attempts', 'Too many tries. Wait an hour and try again.');
  if (!(await secretsMatch(body.inviteCode, inviteCode))) return fail(c, 403, 'bad_code', "That invite code isn't right.");

  const id = crypto.randomUUID();
  const { token, tokenHash } = await newSessionToken();
  await db.batch([
    db
      .prepare('INSERT INTO members (id, display_name, token_hash, timezone, created_at) VALUES (?, ?, ?, ?, ?)')
      .bind(id, body.displayName, tokenHash, body.timezone, now),
    // Only failures count: friends on one Wi-Fi share an IP.
    db.prepare('UPDATE join_attempts SET attempts = attempts - 1 WHERE ip_hash = ? AND hour = ?').bind(ipHash, hour),
  ]);
  setSessionCookie(c, token);
  const me: Me = { id, displayName: body.displayName, timezone: body.timezone, digestEnabled: false, follows: [], pushDevices: 0 };
  return c.json(me, 201);
});

memberRoutes.get('/me', (c) => writeAndReturnMe(c));

memberRoutes.patch('/me', async (c) => {
  const body = await readBody(c, patchBody);
  if (body instanceof Response) return body;
  return writeAndReturnMe(
    c,
    c.env.DB.prepare(
      `UPDATE members SET display_name = COALESCE(?, display_name), timezone = COALESCE(?, timezone),
         digest_enabled = COALESCE(?, digest_enabled) WHERE id = ?`,
    ).bind(
      body.displayName ?? null,
      body.timezone ?? null,
      body.digestEnabled === undefined ? null : Number(body.digestEnabled),
      c.var.member.id,
    ),
  );
});

memberRoutes.delete('/me', async (c) => {
  // Foreign keys cascade to everything else the member has.
  await c.env.DB.prepare('DELETE FROM members WHERE id = ?').bind(c.var.member.id).run();
  clearSessionCookie(c);
  return c.body(null, 204);
});

memberRoutes.put('/me/follows/:mountainId', async (c) => {
  const mountainId = c.req.param('mountainId');
  if (!MOUNTAINS_BY_ID.has(mountainId)) return fail(c, 404, 'not_found', 'Unknown mountain.');
  const body = await readBody(c, followBody);
  if (body instanceof Response) return body;
  const values = [c.var.member.id, mountainId, body.thresholdIn, body.windowHours, body.band];
  return writeAndReturnMe(
    c,
    // Saving unchanged settings keeps the state, or the same storm would alert twice.
    c.env.DB.prepare(
      `DELETE FROM alert_state WHERE member_id = ?1 AND mountain_id = ?2 AND NOT EXISTS (
         SELECT 1 FROM follows WHERE member_id = ?1 AND mountain_id = ?2
           AND threshold_in = ?3 AND window_hours = ?4 AND band = ?5)`,
    ).bind(...values),
    c.env.DB.prepare(
      `INSERT INTO follows (member_id, mountain_id, threshold_in, window_hours, band) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (member_id, mountain_id) DO UPDATE SET
         threshold_in = excluded.threshold_in, window_hours = excluded.window_hours, band = excluded.band`,
    ).bind(...values),
  );
});

memberRoutes.delete('/me/follows/:mountainId', (c) =>
  writeAndReturnMe(
    c,
    c.env.DB.prepare('DELETE FROM follows WHERE member_id = ? AND mountain_id = ?').bind(
      c.var.member.id,
      c.req.param('mountainId'),
    ),
  ),
);

memberRoutes.post('/me/push', async (c) => {
  const body = await readBody(c, subscriptionBody);
  if (body instanceof Response) return body;
  const memberId = c.var.member.id;
  const saved = await c.env.DB.prepare(
    `INSERT INTO push_subscriptions (id, member_id, endpoint, p256dh, auth, created_at)
     SELECT ?1, ?2, ?3, ?4, ?5, ?6
     WHERE EXISTS (SELECT 1 FROM push_subscriptions WHERE member_id = ?2 AND endpoint = ?3)
       OR (SELECT COUNT(*) FROM push_subscriptions WHERE member_id = ?2) < ?7
     ON CONFLICT (endpoint) DO UPDATE SET
       member_id = excluded.member_id, p256dh = excluded.p256dh, auth = excluded.auth
     RETURNING id`,
  )
    .bind(crypto.randomUUID(), memberId, body.endpoint, body.keys.p256dh, body.keys.auth, unixNow(), MAX_DEVICES)
    .first();
  if (!saved) return fail(c, 409, 'too_many_devices', `Notifications are already on for ${MAX_DEVICES} devices.`);
  return writeAndReturnMe(c);
});

memberRoutes.delete('/me/push', async (c) => {
  const body = await readBody(c, endpointBody);
  if (body instanceof Response) return body;
  return writeAndReturnMe(
    c,
    c.env.DB.prepare('DELETE FROM push_subscriptions WHERE member_id = ? AND endpoint = ?').bind(
      c.var.member.id,
      body.endpoint,
    ),
  );
});

memberRoutes.post('/me/push/test', async (c) => {
  const body = await readBody(c, endpointBody);
  if (body instanceof Response) return body;
  const db = c.env.DB;
  const now = unixNow();
  const [claimed, existing] = await db.batch<PushTarget>([
    db
      .prepare(
        `UPDATE push_subscriptions SET last_test_at = ?1
         WHERE member_id = ?2 AND endpoint = ?3 AND (last_test_at IS NULL OR last_test_at <= ?1 - ?4)
         RETURNING id, endpoint, p256dh, auth`,
      )
      .bind(now, c.var.member.id, body.endpoint, TEST_INTERVAL_SECONDS),
    db
      .prepare('SELECT id FROM push_subscriptions WHERE member_id = ? AND endpoint = ?')
      .bind(c.var.member.id, body.endpoint),
  ]);
  if (!existing?.results.length) return fail(c, 404, 'not_found', 'Notifications are not on for this device.');
  const target = claimed?.results[0];
  if (!target) return fail(c, 429, 'too_many_attempts', `Wait ${TEST_INTERVAL_SECONDS} seconds between tests.`);

  const payload = { title: 'Powder Weasels', body: 'Notifications are working.', url: '/settings', tag: 'test' };
  const result = await sendPush(c.env, target, payload, 60);
  if (result !== 'sent') return fail(c, 502, 'push_failed', "The test notification couldn't be sent.");
  return c.body(null, 204);
});

/** Runs the writes and reads the member back in one transaction. */
async function writeAndReturnMe(c: Context<MemberEnv>, ...writes: D1PreparedStatement[]) {
  const db = c.env.DB;
  const id = c.var.member.id;
  const results = await db.batch([
    ...writes,
    db
      .prepare(
        `SELECT display_name, timezone, digest_enabled,
           (SELECT COUNT(*) FROM push_subscriptions WHERE member_id = members.id) AS push_devices
         FROM members WHERE id = ?`,
      )
      .bind(id),
    db
      .prepare(
        `SELECT mountain_id AS mountainId, threshold_in AS thresholdIn, window_hours AS windowHours, band
         FROM follows WHERE member_id = ? ORDER BY mountain_id`,
      )
      .bind(id),
  ]);
  const [members, follows] = results.slice(writes.length);
  const member = members?.results[0] as
    | { display_name: string; timezone: string; digest_enabled: number; push_devices: number }
    | undefined;
  if (!member) return unauthenticated(c);
  return c.json<Me>({
    id,
    displayName: member.display_name,
    timezone: member.timezone,
    digestEnabled: member.digest_enabled === 1,
    follows: (follows?.results ?? []) as Follow[],
    pushDevices: member.push_devices,
  });
}

async function readBody<T>(c: Context, schema: z.ZodType<T>) {
  const json: unknown = await c.req.json().catch(() => undefined);
  const parsed = schema.safeParse(json);
  return parsed.success ? parsed.data : fail(c, 400, 'invalid', parsed.error.issues[0]?.message ?? 'Invalid request.');
}

function isIanaTimezone(name: string): boolean {
  if (!/^[A-Za-z]/.test(name)) return false; // Intl also accepts offsets such as "+07:00"
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

/** One IPv6 customer usually holds a whole /64, so count that as a single address. */
function ipBucket(ip: string): string {
  if (!ip.includes(':')) return ip;
  const [head = '', tail] = ip.split('::');
  const groups = head ? head.split(':') : [];
  if (tail !== undefined) {
    const last = tail ? tail.split(':') : [];
    while (groups.length + last.length < 8) groups.push('0');
    groups.push(...last);
  }
  return groups.slice(0, 4).join(':');
}

function unixNow(): number {
  return Math.floor(Date.now() / 1000);
}
