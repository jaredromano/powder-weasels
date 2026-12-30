import type { Me } from '../../shared/types.ts';
import { ApiFailure, request } from './api.ts';
import { mustInstallFirst, type Platform } from './platform.ts';

const WANTED_KEY = 'pp-notifications';

export type PushBlock = 'needs-install' | 'update-ios' | 'unsupported';

/** Why this browser can't do push at all, or null when it can. */
export function pushBlock(platform: Platform, supported: boolean): PushBlock | null {
  if (mustInstallFirst(platform)) return 'needs-install';
  if (supported) return null;
  return platform.ios ? 'update-ios' : 'unsupported';
}

export const pushSupported = () =>
  'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

/** Whether this device had notifications on, so a subscription the browser dropped can be restored. */
export const pushWanted = () => localStorage.getItem(WANTED_KEY) === 'on';

export async function serviceWorker(): Promise<ServiceWorkerRegistration> {
  await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
  return navigator.serviceWorker.ready;
}

/** Subscribes if needed and saves the subscription. A subscription made with another VAPID key is replaced. */
export async function registerDevice(vapidKey: string): Promise<Me> {
  const { pushManager } = await serviceWorker();
  const key = decodeKey(vapidKey);
  let subscription = await pushManager.getSubscription();
  if (subscription && !sameBytes(subscription.options.applicationServerKey, key)) {
    await request('DELETE', '/me/push', { endpoint: subscription.endpoint });
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await subscribe(pushManager, key);
  const { endpoint, keys } = subscription.toJSON();
  const me = await request<Me>('POST', '/me/push', { endpoint, keys });
  localStorage.setItem(WANTED_KEY, 'on');
  return me;
}

async function subscribe(pushManager: PushManager, applicationServerKey: Uint8Array<ArrayBuffer>) {
  try {
    return await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
  } catch (error) {
    console.error('push subscribe failed', error);
    throw new ApiFailure(0, 'push', "Your browser couldn't set up notifications. Check your connection and try again.");
  }
}

export async function removeDevice(): Promise<Me> {
  const subscription = await currentSubscription();
  const me = subscription
    ? await request<Me>('DELETE', '/me/push', { endpoint: subscription.endpoint })
    : await request<Me>('GET', '/me');
  await dropSubscription();
  return me;
}

/** Stops push on this device without telling the server. */
export async function dropSubscription() {
  localStorage.removeItem(WANTED_KEY);
  if (pushSupported()) await (await currentSubscription())?.unsubscribe();
}

export async function sendTestPush() {
  const subscription = await currentSubscription();
  if (!subscription) throw new ApiFailure(0, 'push', 'Your browser turned notifications off. Reopen the app and try again.');
  await request('POST', '/me/push/test', { endpoint: subscription.endpoint });
}

async function currentSubscription() {
  return (await serviceWorker()).pushManager.getSubscription();
}

function decodeKey(base64url: string) {
  const binary = atob(base64url.replaceAll('-', '+').replaceAll('_', '/'));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function sameBytes(buffer: ArrayBuffer | null, bytes: Uint8Array) {
  if (!buffer) return false;
  const other = new Uint8Array(buffer);
  return other.length === bytes.length && other.every((byte, i) => byte === bytes[i]);
}
