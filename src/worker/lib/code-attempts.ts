import type { Context } from 'hono';
import { hmacHex, secretsMatch, type MemberEnv } from './auth.ts';
import { fail } from './http.ts';

const MAX_ATTEMPTS = 10;

/** Returns the refusal, or null when `given` is the right code. Limits wrong guesses per address, hour and code. */
export async function refuseCode(c: Context<MemberEnv>, secret: string, given: string, wrongMessage: string) {
  const db = c.env.DB;
  const hour = Math.floor(Date.now() / 3_600_000);
  const ipHash = await hmacHex(secret, ipBucket(c.req.header('cf-connecting-ip') ?? 'unknown'));

  // Claim an attempt before checking the code, so parallel guesses can't pass the limit.
  const [, claimed] = await db.batch([
    db.prepare('DELETE FROM join_attempts WHERE hour < ?').bind(hour),
    db
      .prepare(
        `INSERT INTO join_attempts (ip_hash, hour, attempts) VALUES (?1, ?2, 1)
         ON CONFLICT (ip_hash, hour) DO UPDATE SET attempts = attempts + 1 WHERE attempts < ?3
         RETURNING attempts`,
      )
      .bind(ipHash, hour, MAX_ATTEMPTS),
  ]);
  if (!claimed?.results.length) return fail(c, 429, 'too_many_attempts', 'Too many tries. Wait an hour and try again.');
  if (!(await secretsMatch(given, secret))) return fail(c, 403, 'bad_code', wrongMessage);

  // Only failures count: friends on one Wi-Fi share an IP.
  await db
    .prepare('UPDATE join_attempts SET attempts = attempts - 1 WHERE ip_hash = ? AND hour = ?')
    .bind(ipHash, hour)
    .run();
  return null;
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
