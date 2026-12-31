import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { z } from 'zod';
import type { ApiError } from '../../shared/types.ts';

export function fail(c: Context, status: ContentfulStatusCode, code: string, message: string) {
  return c.json<ApiError>({ error: { code, message } }, status);
}

/** Resolves to the 400 response when the body doesn't fit. */
export async function readBody<T>(c: Context, schema: z.ZodType<T>) {
  const json: unknown = await c.req.json().catch(() => undefined);
  const parsed = schema.safeParse(json);
  return parsed.success ? parsed.data : fail(c, 400, 'invalid', parsed.error.issues[0]?.message ?? 'Invalid request.');
}
