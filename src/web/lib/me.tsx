import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { Me } from '../../shared/types.ts';
import { type ApiFailure, request } from './api.ts';
import { forget } from './use-api.ts';

interface MeState {
  /** null means not joined on this device. Only meaningful once status is 'ready'. */
  me: Me | null;
  status: 'loading' | 'ready' | 'error';
  /** False during the first check, for two seconds at most. */
  settled: boolean;
  /** Store the `Me` that a join, follow or settings request returned, or null after leaving. */
  setMe: (me: Me | null) => void;
  reload: () => Promise<void>;
}

const SETTLE_MS = 2000;

const MeContext = createContext<MeState | null>(null);

export function MeProvider({ children }: { children: ReactNode }) {
  const [me, setMeValue] = useState<Me | null>(null);
  const [status, setStatus] = useState<MeState['status']>('loading');
  const [waited, setWaited] = useState(false);
  const writes = useRef(0);

  const setMe = useCallback((next: Me | null) => {
    writes.current++;
    setMeValue(next);
    setStatus('ready');
    if (next) return;
    forget('/ski-days');
    forget('/admin/members');
  }, []);

  const reload = useCallback(async () => {
    const seen = writes.current;
    let next: Me | null = null;
    try {
      next = await request<Me>('GET', '/me');
    } catch (e) {
      if ((e as ApiFailure).status !== 401) return setStatus((current) => (current === 'ready' ? current : 'error'));
    }
    // An answer from before a write would undo it on screen.
    if (seen === writes.current) setMe(next);
  }, [setMe]);

  useEffect(() => {
    const timer = setTimeout(() => setWaited(true), SETTLE_MS);
    return () => clearTimeout(timer);
  }, []);

  // Another tab may have joined or left in the meantime, so check on every return.
  useEffect(() => {
    void reload();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void reload();
    };
    window.addEventListener('online', reload);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('online', reload);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [reload]);

  const settled = waited || status !== 'loading';
  const value = useMemo(() => ({ me, status, settled, setMe, reload }), [me, status, settled, setMe, reload]);
  return <MeContext value={value}>{children}</MeContext>;
}

export function useMe(): MeState {
  const value = useContext(MeContext);
  if (!value) throw new Error('useMe needs MeProvider');
  return value;
}
