import { MOUNTAINS } from '../../shared/mountains.ts';
import type { Env } from '../env.ts';
import { LIST_VERSION, listMountains } from '../routes/forecast.ts';

const PARTS = 4;
// Long enough for a few missed runs.
const ROW_MAX_AGE = 10 * 60;

/** Works out the mountain list ahead of visits, a quarter each minute, because all of it at once is over the CPU limit. */
export async function runList(env: Env, now: number): Promise<void> {
  const size = Math.ceil(MOUNTAINS.length / PARTS);
  const first = (Math.floor(now / 60) % PARTS) * size;
  const rows = await listMountains(env, now, MOUNTAINS.slice(first, first + size));
  if (rows.length === 0) return;
  const save = env.DB.prepare(
    `INSERT INTO list_rows (mountain_id, version, expires_at, summary_json) VALUES (?, ?, ?, ?)
     ON CONFLICT (mountain_id) DO UPDATE SET
       version = excluded.version, expires_at = excluded.expires_at, summary_json = excluded.summary_json`,
  );
  await env.DB.batch(
    rows.map(({ summary, dayEnd }) =>
      // After midnight, "today" is another day.
      save.bind(summary.mountain.id, LIST_VERSION, Math.min(dayEnd, now + ROW_MAX_AGE), JSON.stringify(summary)),
    ),
  );
}
