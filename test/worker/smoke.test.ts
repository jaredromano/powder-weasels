import { env, exports } from 'cloudflare:workers';
import { expect, it } from 'vitest';

it('returns the API error shape for unknown routes', async () => {
  const res = await exports.default.fetch('https://app.test/api/nope');
  expect(res.status).toBe(404);
  expect(await res.json()).toMatchObject({ error: { code: 'not_found' } });
});

it('applies the schema', async () => {
  const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM members').first<{ n: number }>();
  expect(row?.n).toBe(0);
});
