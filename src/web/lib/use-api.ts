import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiFailure, type Loaded, load } from './api.ts';

// Going back to a page shows the last data at once, which also keeps the scroll position.
const cache = new Map<string, Loaded<unknown>>();

export const forget = (path: string) => void cache.delete(path);

/**
 * Loads a GET path and reloads it when the app comes back to the foreground or the connection returns.
 * After a failed reload both `data` and `error` are set. Give the component a `key` if `path` can change.
 */
export function useApi<T>(path: string) {
  const [loaded, setLoaded] = useState(() => cache.get(path) as Loaded<T> | undefined);
  const [error, setError] = useState<ApiFailure | null>(null);

  const writes = useRef(0);

  const reload = useCallback(async () => {
    setError(null);
    try {
      let next: Loaded<T>;
      let seen: number;
      // An answer from before a write would undo it on screen.
      do {
        seen = writes.current;
        next = await load<T>(path);
      } while (seen !== writes.current);
      cache.set(path, next);
      setLoaded(next);
    } catch (e) {
      setError(e as ApiFailure);
    }
  }, [path]);

  /** Applies what a write returned without loading everything again. */
  const update = useCallback(
    (change: (data: T) => T) => {
      writes.current++;
      setLoaded((current) => {
        if (!current) return current;
        const next = { ...current, data: change(current.data) };
        cache.set(path, next);
        return next;
      });
    },
    [path],
  );

  useEffect(() => {
    void reload();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void reload();
    };
    window.addEventListener('online', reload);
    document.addEventListener('visibilitychange', onVisible);
    // A new service worker has no offline copy until the next load.
    navigator.serviceWorker?.addEventListener('controllerchange', reload);
    return () => {
      window.removeEventListener('online', reload);
      document.removeEventListener('visibilitychange', onVisible);
      navigator.serviceWorker?.removeEventListener('controllerchange', reload);
    };
  }, [reload]);

  return { data: loaded?.data, savedAt: loaded?.savedAt ?? null, error, reload, update };
}
