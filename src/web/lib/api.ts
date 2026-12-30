import type { ApiError } from '../../shared/types.ts';

const TIMEOUT_MS = 15_000;

/** Every failed request rejects with this. `status` is 0 when no response arrived. */
export class ApiFailure extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiFailure';
    this.status = status;
    this.code = code;
  }
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface Loaded<T> {
  data: T;
  /** Set when the service worker answered with an offline copy: when that copy was saved. */
  savedAt: string | null;
}

export const load = <T>(path: string) => send<T>('GET', path);

/** `path` is relative to /api. Resolves to undefined for 204. */
export async function request<T>(method: Method, path: string, body?: unknown): Promise<T> {
  return (await send<T>(method, path, body)).data;
}

async function send<T>(method: Method, path: string, body?: unknown): Promise<Loaded<T>> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      signal: AbortSignal.timeout(TIMEOUT_MS),
      ...(body !== undefined && {
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
    });
  } catch {
    throw new ApiFailure(0, 'network', 'No connection to Powder Weasels. Check your signal and try again.');
  }

  if (res.status === 204) return { data: undefined as T, savedAt: null };

  let json: unknown;
  try {
    json = await res.json();
  } catch {
    throw new ApiFailure(res.status, 'bad_response', 'Powder Weasels sent an unreadable answer. Try again in a minute.');
  }
  if (!res.ok) {
    const error = (json as Partial<ApiError> | null)?.error;
    throw new ApiFailure(
      res.status,
      error?.code ?? 'unknown',
      error?.message ?? 'Powder Weasels had a problem. Try again in a minute.',
    );
  }
  return { data: json as T, savedAt: res.headers.get('x-saved-at') };
}
