import { useCallback, useState } from 'react';
import type { ApiFailure } from './api.ts';
import { useMe } from './me.tsx';

/** Runs one member request at a time and holds its progress and error. */
export function useAction() {
  const { setMe } = useMe();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiFailure | null>(null);

  /** Resolves to true when the work succeeded. */
  const run = useCallback(
    async (work: () => Promise<void>) => {
      setBusy(true);
      setError(null);
      try {
        await work();
        return true;
      } catch (e) {
        const failure = e as ApiFailure;
        if (failure.status === 401) setMe(null);
        setError(failure);
        return false;
      } finally {
        setBusy(false);
      }
    },
    [setMe],
  );

  return { busy, error, run };
}
