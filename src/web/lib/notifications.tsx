import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { AppConfig } from '../../shared/types.ts';
import { type ApiFailure, request } from './api.ts';
import { useMe } from './me.tsx';
import { currentPlatform } from './platform.ts';
import { type PushBlock, pushBlock, pushSupported, pushWanted, registerDevice, removeDevice, sendTestPush } from './push.ts';
import { useAction } from './use-action.ts';

export type NotificationStatus = 'loading' | PushBlock | 'not-configured' | 'denied' | 'off' | 'on' | 'failed';

interface NotificationsState {
  status: NotificationStatus;
  /** Not after a failed check, since alerts still arrive then. */
  cantReach: boolean;
  busy: boolean;
  error: ApiFailure | null;
  /** Call directly from a tap handler. */
  turnOn: () => void;
  turnOff: () => void;
  sendTest: () => Promise<boolean>;
}

const NotificationsContext = createContext<NotificationsState | null>(null);

/** Notifications on this device, for the signed-in member. */
export function NotificationsProvider({ children }: { children: ReactNode }) {
  const { me, setMe } = useMe();
  const { busy, error, run } = useAction();
  const [status, setStatus] = useState<NotificationStatus>('loading');
  const memberId = me?.id;
  const cantReach = me?.pushDevices === 0 || status === 'denied' || status === 'off';

  // One change at a time, so a check on return can't undo a tap that is still being saved.
  const queue = useRef(Promise.resolve(true));
  const enqueue = useCallback((work: () => Promise<boolean>) => (queue.current = queue.current.then(work)), []);

  const register = useCallback(
    (turningOn: boolean) =>
      enqueue(async () => {
        const worked = await run(async () => {
          const { vapidPublicKey } = await request<AppConfig>('GET', '/config');
          if (!vapidPublicKey) return setStatus('not-configured');
          if (Notification.permission === 'denied') return setStatus('denied');
          if (Notification.permission !== 'granted' || !(turningOn || pushWanted())) return setStatus('off');
          setMe(await registerDevice(vapidPublicKey));
          setStatus('on');
        });
        // Alerts still arrive when only the check failed.
        if (!worked) setStatus((current) => (current === 'on' ? current : 'failed'));
        return worked;
      }),
    [enqueue, run, setMe],
  );

  // Browsers replace subscriptions and people change permissions in system settings, so check on every return.
  useEffect(() => {
    if (!memberId) {
      setStatus('loading');
      return;
    }
    const block = pushBlock(currentPlatform(), pushSupported());
    if (block) {
      setStatus(block);
      return;
    }
    const check = () => {
      if (document.visibilityState === 'visible') void register(false);
    };
    check();
    window.addEventListener('online', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.removeEventListener('online', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [memberId, register]);

  const value = useMemo<NotificationsState>(
    () => ({
      status,
      cantReach,
      busy,
      error,
      turnOn: async () => {
        // iPhones refuse the question if anything is awaited before it.
        await Notification.requestPermission();
        await register(true);
      },
      turnOff: () =>
        void enqueue(() =>
          run(async () => {
            setMe(await removeDevice());
            setStatus('off');
          }),
        ),
      sendTest: () => enqueue(() => run(sendTestPush)),
    }),
    [status, cantReach, busy, error, enqueue, register, run, setMe],
  );
  return <NotificationsContext value={value}>{children}</NotificationsContext>;
}

export function useNotifications(): NotificationsState {
  const value = useContext(NotificationsContext);
  if (!value) throw new Error('useNotifications needs NotificationsProvider');
  return value;
}
