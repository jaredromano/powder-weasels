import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { Me } from '../../shared/types.ts';
import { type ApiFailure, request } from './api.ts';
import { forget } from './use-api.ts';

interface MeState {
  /** null means not joined on this device. Only meaningful once status is 'ready'. */
  me: Me | null;
  status: 'loading' | 'ready' | 'error';
  /** Store the `Me` that a join, follow or settings request returned, or null after leaving. */
  setMe: (me: Me | null) => void;
  reload: () => Promise<void>;
}

const MeContext = createContext<MeState | null>(null);

export function MeProvider({ children }: { children: ReactNode }) {
  const [me, setMeValue] = useState<Me | null>(null);
  const [status, setStatus] = useState<MeState['status']>('loading');

  const setMe = useCallback((next: Me | null) => {
    setMeValue(next);
    setStatus('ready');
    if (!next) forget('/ski-days');
  }, []);

  const reload = useCallback(async () => {
    try {
      setMe(await request<Me>('GET', '/me'));
    } catch (e) {
      if ((e as ApiFailure).status === 401) setMe(null);
      else setStatus('error');
    }
  }, [setMe]);

  useEffect(() => void reload(), [reload]);

  useEffect(() => {
    if (status !== 'error') return;
    const onVisible = () => {
      if (document.visibilityState === 'visible') void reload();
    };
    window.addEventListener('online', reload);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('online', reload);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [status, reload]);

  const value = useMemo(() => ({ me, status, setMe, reload }), [me, status, setMe, reload]);
  return <MeContext value={value}>{children}</MeContext>;
}

export function useMe(): MeState {
  const value = useContext(MeContext);
  if (!value) throw new Error('useMe needs MeProvider');
  return value;
}
