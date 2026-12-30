import { expect, it } from 'vitest';
import { detectPlatform, mustInstallFirst } from '../../src/web/lib/platform.ts';
import { pushBlock } from '../../src/web/lib/push.ts';

const iphone = { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) Safari/604.1', maxTouchPoints: 5 };
const macAgent = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/18.5 Safari/605.1.15';
const android = { userAgent: 'Mozilla/5.0 (Linux; Android 10; K) Chrome/140.0.0.0 Mobile', maxTouchPoints: 5 };

it('sends iPhone and iPad browser tabs to the install steps first', () => {
  expect(mustInstallFirst(detectPlatform(iphone, false))).toBe(true);
  expect(mustInstallFirst(detectPlatform({ userAgent: macAgent, maxTouchPoints: 5 }, false))).toBe(true);
});

it('lets the installed iPhone app, Android and Macs join directly', () => {
  expect(mustInstallFirst(detectPlatform({ ...iphone, standalone: true }, false))).toBe(false);
  expect(mustInstallFirst(detectPlatform(iphone, true))).toBe(false);
  expect(mustInstallFirst(detectPlatform(android, false))).toBe(false);
  expect(mustInstallFirst(detectPlatform({ userAgent: macAgent, maxTouchPoints: 0 }, false))).toBe(false);
});

it('explains why push is unavailable', () => {
  expect(pushBlock({ ios: true, installed: false }, false)).toBe('needs-install');
  expect(pushBlock({ ios: true, installed: true }, false)).toBe('update-ios');
  expect(pushBlock({ ios: false, installed: false }, false)).toBe('unsupported');
  expect(pushBlock({ ios: true, installed: true }, true)).toBeNull();
});
