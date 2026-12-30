import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { MOUNTAINS_BY_ID } from '../../shared/mountains.ts';
import type { SkiDay } from '../../shared/types.ts';
import { requireMember, requireSameOrigin, type MemberEnv } from '../lib/auth.ts';
import { fail } from '../lib/http.ts';

export const skiDayRoutes = new Hono<MemberEnv>();

skiDayRoutes.use('/ski-days/*', requireSameOrigin, requireMember);

skiDayRoutes.get('/ski-days', async (c) => {
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: c.var.member.timezone }).format(new Date());
  const { results } = await c.env.DB.prepare(
    `SELECT s.mountain_id, s.ski_date, m.id, m.display_name
     FROM ski_days s JOIN members m ON m.id = s.member_id
     WHERE s.ski_date BETWEEN ? AND ?
     ORDER BY s.ski_date, s.mountain_id, m.display_name COLLATE NOCASE, m.id`,
  )
    .bind(today, addDays(today, 14))
    .all<{ mountain_id: string; ski_date: string; id: string; display_name: string }>();

  const days: SkiDay[] = [];
  for (const row of results) {
    let day = days.at(-1);
    if (day?.mountainId !== row.mountain_id || day.date !== row.ski_date) {
      day = { mountainId: row.mountain_id, date: row.ski_date, people: [] };
      days.push(day);
    }
    day.people.push({ id: row.id, displayName: row.display_name });
  }
  return c.json(days);
});

skiDayRoutes.put('/ski-days/:mountainId/:date', (c) =>
  updateSkiDay(c, 'INSERT INTO ski_days (member_id, mountain_id, ski_date) VALUES (?, ?, ?) ON CONFLICT DO NOTHING'),
);

skiDayRoutes.delete('/ski-days/:mountainId/:date', (c) =>
  updateSkiDay(c, 'DELETE FROM ski_days WHERE member_id = ? AND mountain_id = ? AND ski_date = ?'),
);

async function updateSkiDay(c: Context<MemberEnv, '/ski-days/:mountainId/:date'>, sql: string) {
  const { mountainId, date } = c.req.param();
  if (!MOUNTAINS_BY_ID.has(mountainId)) return fail(c, 404, 'not_found', 'Unknown mountain.');
  // A day of slack on each side covers members ahead of or behind UTC.
  const utcToday = new Date().toISOString().slice(0, 10);
  if (!z.iso.date().safeParse(date).success || date < addDays(utcToday, -1) || date > addDays(utcToday, 15)) {
    return fail(c, 400, 'invalid', 'Pick a day in the next two weeks.');
  }

  const db = c.env.DB;
  const [, people] = await db.batch<SkiDay['people'][number]>([
    db.prepare(sql).bind(c.var.member.id, mountainId, date),
    db
      .prepare(
        `SELECT m.id, m.display_name AS displayName FROM ski_days s JOIN members m ON m.id = s.member_id
         WHERE s.mountain_id = ? AND s.ski_date = ? ORDER BY m.display_name COLLATE NOCASE, m.id`,
      )
      .bind(mountainId, date),
  ]);
  return c.json<SkiDay>({ mountainId, date, people: people?.results ?? [] });
}

function addDays(date: string, days: number): string {
  return new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10);
}
