import { createServer, request as httpRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { devices, expect, type Page, test } from '@playwright/test';
import { ADMIN_CODE, INVITE_CODE } from './data.ts';

async function join(page: Page, name: string) {
  await page.goto('/settings');
  await page.getByLabel('Invite code').fill(INVITE_CODE);
  await page.getByLabel('Your name').fill(name);
  await page.getByRole('button', { name: 'Join', exact: true }).click();
  await expect(page.getByText(`You're in as ${name}.`)).toBeVisible();
}

const row = (page: Page, mountain: string) =>
  page.getByRole('listitem').filter({ has: page.getByRole('link', { name: mountain, exact: true }) });

test('anyone can browse forecasts without joining', async ({ page }) => {
  const errors: Error[] = [];
  page.on('pageerror', (error) => errors.push(error));

  await page.goto('/');
  await expect(page.locator('.row-link').first()).toHaveText('Snowbird');
  await expect(row(page, 'Snowbird')).toContainText('Next 5 days: 12″, forecasts range from 6″ to 24″.');
  await expect(row(page, 'Snowbird')).toContainText('64″ base depth');
  await expect(row(page, 'Snowbird')).toContainText('Previous 5 days: 9″ measured.');
  await expect(row(page, 'Snowbird')).toContainText('Previous 6–10 days: 0″ measured.');
  await expect(row(page, 'Snowbird')).toContainText('Last 24 h: 5″ measured.');
  await expect(row(page, 'Mt. Baker')).toContainText('Old forecast, 20 h ago');
  await expect(row(page, 'Taos Ski Valley')).toContainText('No forecast yet');
  await expect(row(page, 'Mammoth Mountain')).toContainText('Previous 6–10 days: 5″ estimated.');
  await expect(row(page, 'Stowe')).toContainText('Previous 5 days: <1″ estimated.');

  await page.getByRole('link', { name: 'Snowbird', exact: true }).click();
  await expect(page.getByText('12″ at the summit in the next 5 days')).toBeVisible();
  const outlook = page.getByRole('region', { name: 'Next 10 days' });
  await expect(outlook.getByRole('button')).toHaveCount(10);
  await expect(outlook.getByRole('button').nth(1)).toHaveAccessibleName(/: 6″, forecasts range from 3″ to 12″$/);
  await outlook.getByText('Base', { exact: true }).click();
  await expect(page.getByText('12″ at the base in the next 5 days')).toBeVisible();
  const past = page.getByRole('region', { name: 'Past 10 days' });
  await expect(past.getByRole('row')).toHaveCount(14);
  await expect(past.getByRole('row').nth(1)).toHaveText(/^Today so far(<1″|0″){3}3″$/);
  await expect(past.getByRole('row').nth(2)).toHaveText('Previous 5 days15″10″5″9″');
  await expect(past.getByRole('row').nth(3)).toContainText('3″2″1″9″');
  await expect(past.getByRole('row').nth(8)).toHaveText('Previous 6–10 days15″10″5″0″');
  await expect(page.getByRole('link', { name: 'Join to get storm alerts' })).toBeVisible();
  await expect(page.getByRole('heading', { name: "Who's in" })).toHaveCount(0);
  expect(errors).toEqual([]);
});

const scrolled = (page: Page) => page.locator('.timeline-rows').evaluate((el) => Math.round(el.scrollLeft));
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

test('the list opens on the last 24 hours and every row pans together', async ({ page }) => {
  for (const [width, fits] of [[375, true], [360, true], [320, false]] as const) {
    await page.setViewportSize({ width, height: 700 });
    await page.goto('/');
    const box = (await row(page, 'Vail').locator('.last-day').boundingBox())!;
    expect(Math.abs(box.x + box.width / 2 - width / 2)).toBeLessThan(2);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    if (fits) {
      const periods = await row(page, 'Vail').locator('.period').evaluateAll((all) => all.map((el) => el.getBoundingClientRect()));
      expect(periods[1]!.left).toBeGreaterThanOrEqual(15);
      expect(periods[3]!.right).toBeLessThanOrEqual(width - 15);
    }
  }

  await page.getByRole('button', { name: 'Later' }).click();
  await expect(page.getByRole('button', { name: 'Later' })).toHaveAttribute('aria-disabled', 'true');
  const end = await scrolled(page);
  expect((await row(page, 'Vail').getByRole('link').boundingBox())!.x).toBeGreaterThanOrEqual(0);
  await page.getByText('Ikon', { exact: true }).click();
  expect(await scrolled(page)).toBe(end);

  await page.getByRole('button', { name: 'Earlier' }).click();
  await expect.poll(() => scrolled(page)).toBe(Math.round(end / 2));
  await page.getByRole('button', { name: 'Earlier' }).click();
  await expect(page.getByRole('button', { name: 'Earlier' })).toHaveAttribute('aria-disabled', 'true');
  expect(await scrolled(page)).toBe(0);
});

test('a phone without a narrow font still centers the last 24 hours', async ({ page }) => {
  await page.addInitScript(() =>
    addEventListener('DOMContentLoaded', () => {
      const style = document.createElement('style');
      style.textContent = '.snow-rows * { font-family: monospace !important }';
      document.head.append(style);
    }),
  );
  await page.setViewportSize({ width: 375, height: 700 });
  await page.goto('/');
  const box = (await row(page, 'Vail').locator('.last-day').boundingBox())!;
  expect(Math.abs(box.x + box.width / 2 - 375 / 2)).toBeLessThan(2);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
});

test('all twenty days fit a tablet without panning', async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.goto('/');
  await expect(row(page, 'Vail').locator('.period .day')).toHaveCount(20);
  await expect(page.getByRole('button', { name: 'Later' })).toBeHidden();
  expect(await page.locator('.timeline-rows').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
});

test('every mountain names its columns, also when one is partly off screen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/');
  for (const mountain of ['Snowbird', 'Vail']) {
    await expect(row(page, mountain).locator('.period-name')).toHaveText([
      /^Previous 6–10 days/, /^Previous 5 days/, /^Last 24 h/, /^Next 5 days/, /^Days 6–10, less certain/,
    ]);
    const previous = row(page, mountain).locator('.period').nth(1).locator('p');
    for (const line of await previous.all()) expect((await line.boundingBox())!.x).toBeGreaterThanOrEqual(15);
  }
});

test('coming back from a mountain keeps the days and the place in the list', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 700 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Later' }).click();
  await expect(page.getByRole('button', { name: 'Later' })).toHaveAttribute('aria-disabled', 'true');
  const link = row(page, 'Vail').getByRole('link');
  await link.scrollIntoViewIfNeeded();
  const [days, top] = [await scrolled(page), (await link.boundingBox())!.y];
  for (let i = 0; i < 2; i++) {
    await link.click();
    await expect(page.getByRole('heading', { level: 1, name: 'Vail' })).toBeVisible();
    await page.goBack();
    await expect(link).toBeVisible();
    await expect.poll(async () => Math.abs((await link.boundingBox())!.y - top)).toBeLessThan(2);
    expect(await scrolled(page)).toBe(days);
  }
});

test('tapping the days opens the mountain', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 700 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Later' }).click();
  await expect(page.getByRole('button', { name: 'Later' })).toHaveAttribute('aria-disabled', 'true');
  const nextDays = row(page, 'Snowbird').locator('.period').nth(3);
  for (const target of [nextDays.locator('.pile').first(), nextDays.locator('.day-amount').first(), nextDays.locator('p').last()]) {
    const box = (await target.boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height - 3);
    await expect(page.getByRole('heading', { level: 1, name: 'Snowbird' })).toBeVisible();
    await page.goBack();
    await expect(nextDays).toBeVisible();
  }
});

test('the Weather Service forecast is listed where it applies', async ({ page }) => {
  await page.goto('/m/snowbird');
  const outlook = page.getByRole('region', { name: 'Next 10 days' });
  const service = outlook.locator('figcaption li', { hasText: 'NWS (US)' });
  await outlook.locator('button.day').nth(1).click();
  await expect(service).toContainText('5″');
  await outlook.locator('button.day').nth(8).click();
  await expect(service).toContainText('–');
  await page.getByText('Every forecast, every day').click();
  await expect(page.getByRole('columnheader', { name: 'NWS' })).toBeVisible();

  await page.goto('/m/whistler-blackcomb');
  await expect(outlook.locator('figcaption li')).toHaveCount(3);
});

test('how far the models agree is said about the next 5 days', async ({ page }) => {
  await page.goto('/m/alta');
  await expect(page.locator('.lead-detail')).toHaveText(
    /^All three forecasts agree\. Days 6 to 10 show 12″, but that is less certain\.$/,
  );
});

test('pages fit a phone with the page or its text enlarged', async ({ page }) => {
  await page.setViewportSize({ width: 288, height: 640 });
  await page.goto('/m/snowbird');
  await expect(page.getByRole('region', { name: 'Next 10 days' })).toBeVisible();
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.addStyleTag({ content: ':root { font-size: 150% }' });
  expect(await overflow(page)).toBeLessThanOrEqual(0);

  await page.goto('/');
  await page.addStyleTag({ content: ':root { font-size: 200% }' });
  await expect(row(page, 'Snowbird')).toBeVisible();
  expect(await overflow(page)).toBeLessThanOrEqual(0);
});

test('the mountain page fits a phone with text at twice its size', async ({ page }) => {
  // To the layout, half the width is the same as twice the font size.
  await page.setViewportSize({ width: 188, height: 406 });
  await page.goto('/m/snowbird');
  await expect(page.getByRole('region', { name: 'Next 10 days' })).toBeVisible();
  await page.getByText('Every forecast, every day').click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  for (const heading of await page.locator('.outlook-half p').all()) {
    expect(await heading.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(0);
  }
});

test('pages wait briefly for the sign-in check, so nothing moves under a finger', async ({ page }) => {
  let answer = true;
  await page.route('**/api/me', async (route) => {
    if (!answer) return;
    await new Promise((done) => setTimeout(done, 400));
    await route.continue();
  });
  await page.goto('/');
  await expect(page.locator('.timeline')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Join' })).toBeVisible({ timeout: 1 });

  answer = false;
  await page.goto('/m/snowbird');
  await expect(page.getByText('12″ at the summit in the next 5 days')).toBeVisible();
});

test('the notice about notifications being off appears with the page', async ({ page }) => {
  await join(page, 'Noel');
  await page.evaluate(() =>
    fetch('/api/me/follows/snowbird', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ thresholdIn: 6, windowHours: 48, band: 'summit' }),
    }),
  );
  await page.route('**/api/config', () => {});
  await page.goto('/m/snowbird');
  await expect(page.getByText('12″ at the summit in the next 5 days')).toBeVisible();
  await expect(page.getByText("Notifications are off, so this alert can't reach you.")).toBeVisible({ timeout: 1 });
});

test('the sticky header never covers the focused mountain', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 700 });
  await page.goto('/');
  await page.locator('.row-link').nth(20).focus();
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Shift+Tab');
    const gap = await page.evaluate(
      () =>
        document.activeElement!.getBoundingClientRect().top -
        document.querySelector('.pan')!.getBoundingClientRect().bottom,
    );
    expect(gap).toBeGreaterThanOrEqual(0);
  }
});

test('the pass filter hides other mountains and is remembered', async ({ page }) => {
  await page.goto('/');
  await expect(row(page, 'Vail')).toBeVisible();
  await page.getByText('Epic', { exact: true }).click();
  await expect(row(page, 'Eldora')).toHaveCount(0);
  await expect(page.locator('.snow-rows > li')).toHaveCount(44);
  await page.getByText('Ikon', { exact: true }).click();
  await expect(row(page, 'Vail')).toHaveCount(0);
  await expect(page.locator('.snow-rows > li')).toHaveCount(24);

  await page.reload();
  await expect(row(page, 'Eldora')).toBeVisible();
  await expect(row(page, 'Vail')).toHaveCount(0);
  await page.getByText('All', { exact: true }).click();
  await expect(row(page, 'Vail')).toBeVisible();
});

test('the region filter works together with the pass filter', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 700 });
  await page.goto('/');
  const rows = page.locator('.snow-rows > li');
  const region = page.getByLabel('Region');
  await page.getByText('Ikon', { exact: true }).click();
  await region.selectOption('Colorado');
  await expect(rows).toHaveCount(9);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  await page.reload();
  await expect(rows).toHaveCount(9);
  await expect(region.locator('option:checked')).toHaveText('Colorado (9)');

  await region.selectOption('Montana');
  await page.getByText('Epic', { exact: true }).click();
  await expect(page.getByText('No Epic Pass mountains in Montana.')).toBeVisible();
  await page.getByRole('button', { name: 'Show all regions' }).click();
  await expect(rows).toHaveCount(44);
});

test('joining needs the right invite code and lasts after a reload', async ({ page }) => {
  await page.goto('/settings');
  await page.getByLabel('Invite code').fill('wrong');
  await page.getByLabel('Your name').fill('Robin');
  await page.getByRole('button', { name: 'Join', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText("That invite code isn't right.");

  await page.getByLabel('Invite code').fill(INVITE_CODE);
  await page.getByRole('button', { name: 'Join', exact: true }).click();
  await expect(page.getByText("You're in as Robin.")).toBeVisible();
  await page.reload();
  await expect(page.getByText("You're in as Robin.")).toBeVisible();
});

test('a member can follow a mountain at their own amount', async ({ page }) => {
  await join(page, 'Frankie');
  await page.goto('/m/snowbird');
  await page.getByRole('button', { name: 'Follow', exact: true }).click();

  const editor = page.getByRole('dialog');
  await page.keyboard.press('Escape');
  await expect(editor).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Follow', exact: true })).toBeFocused();
  await page.getByRole('button', { name: 'Follow', exact: true }).click();

  await editor.getByLabel('Inches of snow').fill('10');
  await editor.getByText('24 h', { exact: true }).click();
  await expect(editor.getByText('The forecast is now 6″, not enough for an alert.')).toBeVisible();
  await editor.getByText('48 h', { exact: true }).click();
  await expect(editor.getByText('The forecast is now 12″, enough for an alert.')).toBeVisible();
  await editor.getByRole('button', { name: 'Follow', exact: true }).click();

  await expect(editor).toHaveCount(0);
  await page.reload();
  await expect(page.getByText('Alerts you at 10″ or more in 48 hours at the summit.')).toBeVisible();
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Following' })).toBeVisible();
});

test("two members see each other's ski days", async ({ page, browser, baseURL }) => {
  await join(page, 'Alex');
  await page.goto('/whos-in');
  await page.getByLabel('Mountain', { exact: true }).selectOption('Stowe');
  await page.getByRole('button', { name: "I'm in", exact: true }).click();
  await expect(row(page, 'Stowe')).toContainText('You');

  const friend = await browser.newContext({ baseURL });
  const friendPage = await friend.newPage();
  await join(friendPage, 'Bailey');
  await friendPage.goto('/whos-in');
  await expect(row(friendPage, 'Stowe')).toContainText('Alex');
  await row(friendPage, 'Stowe').getByRole('button').click();
  await expect(row(friendPage, 'Stowe')).toContainText('You and Alex');
  await friend.close();

  await page.reload();
  await expect(row(page, 'Stowe')).toContainText('You and Bailey');
});

const returnToApp = (page: Page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

test("I'm in saves the day on screen after the app was open for days", async ({ page }) => {
  await join(page, 'Quinn');
  await page.clock.setSystemTime(Date.now() - 2 * 86_400_000);
  await page.goto('/whos-in');
  await page.getByLabel('Mountain', { exact: true }).selectOption('Alta');
  await page.clock.setSystemTime(Date.now());
  await returnToApp(page);

  await expect(page.getByLabel('Day', { exact: true }).locator('option:checked')).toHaveText(/^Today/);
  const shown = await page.getByLabel('Day', { exact: true }).inputValue();
  const saved = page.waitForRequest((request) => request.method() === 'PUT');
  await page.getByRole('button', { name: "I'm in", exact: true }).click();
  expect((await saved).url()).toContain(`/ski-days/alta/${shown}`);
  await expect(page.getByRole('button', { name: "You're in" })).toBeVisible();
});

test('joining and leaving in another tab show up on return', async ({ page, context }) => {
  await page.goto('/settings');
  await expect(page.getByLabel('Invite code')).toBeVisible();
  const other = await context.newPage();
  await join(other, 'Tess');
  await returnToApp(page);
  await expect(page.getByText("You're in as Tess.")).toBeVisible();

  await page.goto('/whos-in');
  await expect(page.getByRole('button', { name: "I'm in", exact: true })).toBeVisible();
  await page.route('**/api/me', (route) => route.abort());
  const failed = page.waitForEvent('requestfailed');
  await returnToApp(page);
  await failed;
  await expect(page.getByRole('button', { name: "I'm in", exact: true })).toBeVisible();
  await page.unroute('**/api/me');

  await other.evaluate(() => fetch('/api/me', { method: 'DELETE' }));
  await returnToApp(page);
  await expect(page.getByRole('heading', { name: "See who's skiing, and when" })).toBeVisible();
});

test('a failed refresh is tried again when the connection returns', async ({ page }) => {
  await join(page, 'Sky');
  await page.goto('/whos-in');
  await expect(page.getByRole('button', { name: "I'm in", exact: true })).toBeVisible();
  await page.route('**/api/ski-days', (route) => route.abort());
  await returnToApp(page);
  await expect(page.getByText("Couldn't refresh.")).toBeVisible();
  await page.unroute('**/api/ski-days');
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(page.getByText("Couldn't refresh.")).toHaveCount(0);
});

test("a day that didn't save says so in its own row", async ({ page }) => {
  await join(page, 'Riley');
  await page.goto('/whos-in');
  await page.getByLabel('Mountain', { exact: true }).selectOption('Big Sky');
  await page.getByRole('button', { name: "I'm in", exact: true }).click();
  await page.route('**/api/ski-days/**', (route) => route.abort());
  await row(page, 'Big Sky').getByRole('button').click();
  await expect(row(page, 'Big Sky').getByRole('alert')).toContainText('No connection');
  await expect(page.getByRole('alert')).toHaveCount(1);
});

test('a refresh that started before a tap does not undo it', async ({ page }) => {
  await join(page, 'Sage');
  await page.goto('/whos-in');
  await page.getByLabel('Mountain', { exact: true }).selectOption('Copper Mountain');

  let release = () => {};
  const released = new Promise<void>((done) => (release = done));
  let held = false;
  await page.route('**/api/ski-days', async (route) => {
    if (held) return route.continue();
    held = true;
    const response = await route.fetch();
    await released;
    await route.fulfill({ response });
  });
  await returnToApp(page);
  await expect.poll(() => held).toBe(true);
  await page.getByRole('button', { name: "I'm in", exact: true }).click();
  await expect(page.getByRole('button', { name: "You're in" })).toBeVisible();
  const late = page.waitForResponse((response) => response.url().endsWith('/api/ski-days'));
  release();
  await (await late).finished();
  await page.evaluate(() => new Promise((done) => setTimeout(done, 200)));
  await expect(page.getByRole('button', { name: "You're in" })).toBeVisible();
});

test.describe('with notifications on', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('**/api/config', (route) => route.fulfill({ json: { vapidPublicKey: 'BAQI' } }));
    // A stand-in for the browser's push service, which tests must not contact.
    await page.addInitScript((endpoint) => {
      Object.defineProperty(Notification, 'permission', { get: () => 'granted' });
      Notification.requestPermission = async () => 'granted';
      let subscription: object | null = null;
      const create = async (options: object) =>
        (subscription = {
          endpoint,
          options,
          toJSON: () => ({ endpoint, keys: { p256dh: `B${'A'.repeat(86)}`, auth: 'A'.repeat(22) } }),
          unsubscribe: async () => (subscription = null) === null,
        });
      Object.assign(PushManager.prototype, { getSubscription: async () => subscription, subscribe: create });
    }, `https://fcm.googleapis.com/fcm/send/${crypto.randomUUID()}`);
  });
  const isOn = (page: Page) => page.getByText('On for this device.');

  test('blocking them later shows that alerts and the digest cannot arrive', async ({ page }) => {
    await join(page, 'Vic');
    await page.getByRole('button', { name: 'Turn on notifications' }).click();
    await expect(isOn(page)).toBeVisible();
    await page.goto('/m/snowbird');
    await page.getByRole('button', { name: 'Follow', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Follow', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Change alert' })).toBeVisible();
    const cantReach = page.getByText("Notifications are off, so this alert can't reach you.");
    await expect(cantReach).toHaveCount(0);

    await page.evaluate(() => Object.defineProperty(Notification, 'permission', { get: () => 'denied' }));
    await returnToApp(page);
    await expect(cantReach).toBeVisible();
    await page.getByRole('link', { name: 'See how to turn them on' }).click();
    await page.getByRole('switch', { name: 'Send me the digest' }).click();
    await expect(page.getByText('Turn on notifications above to start getting it.')).toBeVisible();
  });

  test('losing the signal does not show them as off', async ({ page }) => {
    await join(page, 'Toni');
    await page.getByRole('button', { name: 'Turn on notifications' }).click();
    await expect(isOn(page)).toBeVisible();
    await page.route('**/api/config', (route) => route.abort());
    await returnToApp(page);
    await expect(page.getByRole('alert')).toContainText('No connection');
    await expect(isOn(page)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Turn off' })).toBeVisible();
    await page.unroute('**/api/config');
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect(page.getByRole('alert')).toHaveCount(0);
  });

  test('switching apps while turning them off does not turn them back on', async ({ page }) => {
    await join(page, 'Uma');
    await page.getByRole('button', { name: 'Turn on notifications' }).click();
    await expect(isOn(page)).toBeVisible();

    const sent: string[] = [];
    await page.route('**/api/me/push', async (route) => {
      sent.push(route.request().method());
      await new Promise((done) => setTimeout(done, 500));
      await route.continue();
    });
    await page.getByRole('button', { name: 'Turn off' }).click();
    await expect.poll(() => sent).toEqual(['DELETE']);
    const checked = page.waitForResponse('**/api/config');
    await returnToApp(page);
    await checked;
    await expect(page.getByRole('button', { name: 'Turn on notifications' })).toBeEnabled();
    expect(sent).toEqual(['DELETE']);
  });
});

test('the digest setting is saved', async ({ page }) => {
  await join(page, 'Devon');
  const digest = page.getByRole('switch', { name: 'Send me the digest' });
  await expect(digest).not.toBeChecked();
  await digest.click();
  await expect(digest).toBeChecked();
  await expect(page.getByRole('link', { name: 'Pick a mountain to follow' })).toBeVisible();
  await page.reload();
  await expect(digest).toBeChecked();
});

test('saving keeps keyboard focus and ignores a second press', async ({ page }) => {
  await join(page, 'Morgan');
  const digest = page.getByRole('switch', { name: 'Send me the digest' });
  await digest.press('Space');
  await expect(digest).toBeChecked();
  await expect(digest).toBeEnabled();
  await expect(digest).toBeFocused();

  await page.goto('/whos-in');
  await page.getByLabel('Mountain', { exact: true }).selectOption('Breckenridge');
  let saves = 0;
  await page.route('**/api/ski-days/**', async (route) => {
    saves++;
    await new Promise((done) => setTimeout(done, 300));
    await route.continue();
  });
  await page.getByRole('button', { name: "I'm in", exact: true }).press('Enter');
  await expect.poll(() => saves).toBe(1);
  await page.keyboard.press('Enter');
  const done = page.getByRole('button', { name: "You're in" });
  await expect(done).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(done).toHaveAttribute('aria-busy', 'false');
  expect(saves).toBe(1);
});

test('a member can change their name', async ({ page }) => {
  await join(page, 'Jo');
  await page.getByRole('button', { name: 'Change your name' }).click();
  const name = page.getByRole('dialog').getByLabel('Your name');
  await expect(name).toHaveValue('Jo');
  await name.fill('   ');
  await name.press('Enter');
  await expect(page.getByRole('alert')).toHaveText('Enter a name of 1 to 30 characters.');
  await name.fill('Joanna');
  await name.press('Enter');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText("You're in as Joanna.")).toBeVisible();
  await expect(page.getByRole('button', { name: 'Change your name' })).toBeFocused();
  await page.reload();
  await expect(page.getByText("You're in as Joanna.")).toBeVisible();
});

test('the admin code opens the member list, where someone can be removed', async ({ page, browser, baseURL }) => {
  const friend = await browser.newContext({ baseURL });
  const friendPage = await friend.newPage();
  await join(friendPage, 'TheLegendaryPowderHoundMike');
  await page.setViewportSize({ width: 375, height: 700 });
  await join(page, 'Organizer');
  await page.getByRole('link', { name: 'Manage members' }).click();
  await page.getByLabel('Admin code').fill(INVITE_CODE);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('alert')).toHaveText("That admin code isn't right.");
  await page.getByLabel('Admin code').fill(ADMIN_CODE);
  await page.getByRole('button', { name: 'Continue' }).click();

  const you = page.getByRole('listitem').filter({ hasText: 'Organizer' });
  await expect(you.getByText('You', { exact: true })).toBeVisible();
  await expect(you.getByRole('button')).toHaveCount(0);
  expect(await overflow(page)).toBeLessThanOrEqual(0);

  await page.reload();
  await page.getByRole('button', { name: 'Remove TheLegendaryPowderHoundMike' }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByText('Notifications off.')).toBeVisible();
  expect(await sheet.evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0);
  await page.getByRole('dialog').getByRole('button', { name: 'Remove TheLegendaryPowderHoundMike' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('listitem').filter({ hasText: 'TheLegendaryPowderHoundMike' })).toHaveCount(0);
  await expect(you).toBeVisible();

  await friendPage.reload();
  await expect(friendPage.getByRole('heading', { name: 'Join Powder Weasels' })).toBeVisible();
  await friend.close();
});

test('a changed admin code asks for the new one and then works', async ({ page }) => {
  await join(page, 'New Code Nora');
  await page.getByRole('link', { name: 'Manage members' }).click();
  const enter = async () => {
    await page.getByLabel('Admin code').fill(ADMIN_CODE);
    await page.getByRole('button', { name: 'Continue' }).click();
  };
  await enter();
  const you = page.getByRole('listitem').filter({ hasText: 'New Code Nora' });
  await expect(you).toBeVisible();

  const refuse = (status: number, code: string) =>
    page.route('**/api/admin/members', (route) => route.fulfill({ status, json: { error: { code, message: 'No.' } } }));
  await page.getByRole('link', { name: 'Settings' }).first().click();
  await refuse(403, 'not_admin');
  await page.getByRole('link', { name: 'Manage members' }).click();
  await expect(page.getByLabel('Admin code')).toBeVisible();
  await page.unroute('**/api/admin/members');
  await enter();
  await expect(you).toBeVisible();

  await page.getByRole('link', { name: 'Settings' }).first().click();
  await refuse(401, 'unauthenticated');
  await page.getByRole('link', { name: 'Manage members' }).click();
  await expect(page.getByText('Join first, then come back here.')).toBeVisible();
});

test('leaving deletes the member and their ski days', async ({ page, browser, baseURL }) => {
  await join(page, 'Leaving');
  await page.evaluate(async () => {
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    await fetch(`/api/ski-days/telluride/${tomorrow}`, { method: 'PUT' });
  });
  const friend = await browser.newContext({ baseURL });
  const friendPage = await friend.newPage();
  await join(friendPage, 'Staying');
  await friendPage.goto('/m/telluride');
  await expect(friendPage.getByText('Leaving', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Leave Powder Weasels' }).click();
  await page.getByRole('button', { name: 'Leave and delete my data' }).click();
  await expect(page.getByRole('heading', { name: 'Join Powder Weasels' })).toBeVisible();
  expect(await page.evaluate(() => fetch('/api/me').then((res) => res.status))).toBe(401);
  await friendPage.reload();
  await expect(friendPage.getByText('Nobody has added a day here yet.')).toBeVisible();
  await friend.close();
});

test('an iPhone browser tab shows install steps, and the installed app asks for the code', async ({ browser, baseURL }) => {
  const iphone = { ...devices['iPhone 15'], baseURL };
  const safari = await browser.newContext(iphone);
  const tab = await safari.newPage();
  await tab.goto('/settings');
  await expect(tab.getByRole('heading', { name: 'Add Powder Weasels to your home screen' })).toBeVisible();
  await expect(tab.getByText('Add to Home Screen', { exact: true })).toBeVisible();
  await expect(tab.getByLabel('Invite code')).toHaveCount(0);
  await safari.close();

  const homeScreen = await browser.newContext(iphone);
  await homeScreen.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
  const app = await homeScreen.newPage();
  await app.goto('/settings');
  await expect(app.getByLabel('Invite code')).toBeVisible();
  await homeScreen.close();
});

test('the last forecast opens without a connection', async ({ page, baseURL }) => {
  const { server, origin } = await proxyTo(baseURL!);
  await page.goto(origin);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await expect.poll(() => page.evaluate(async () => [
    await caches.match('/').then(Boolean),
    await caches.match('/api/v2/mountains').then(Boolean),
  ])).toEqual([true, true]);

  server.closeAllConnections();
  await new Promise((done) => server.close(done));
  await page.reload();
  await expect(page.locator('.row-link').first()).toHaveText('Snowbird');
  await expect(page.getByText("The latest forecast didn't load. This one was saved")).toBeVisible();
});

/**
 * A server the test can take away. Playwright's offline switch doesn't reach the service worker.
 * It drops cache-control, as if the browser's own 5-minute copy had already expired.
 */
async function proxyTo(target: string): Promise<{ server: Server; origin: string }> {
  const server = createServer((req, res) => {
    const upstream = httpRequest(new URL(req.url!, target), { method: req.method, headers: req.headers }, (answer) => {
      const { 'cache-control': _, ...headers } = answer.headers;
      res.writeHead(answer.statusCode!, headers);
      answer.pipe(res);
    });
    upstream.on('error', () => res.destroy());
    req.pipe(upstream);
  });
  await new Promise<void>((done) => server.listen(0, 'localhost', done));
  return { server, origin: `http://localhost:${(server.address() as AddressInfo).port}` };
}

test('an unreadable forecast shows a reload button instead of a blank page', async ({ page }) => {
  await page.route('**/api/v2/mountains', (route) => route.fulfill({ json: [{ mountain: { id: 'old' } }] }));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Something went wrong' })).toBeVisible();
  await page.unroute('**/api/v2/mountains');
  await page.getByRole('button', { name: 'Reload' }).click();
  await expect(row(page, 'Vail')).toBeVisible();
});

test('favorites are picked with a star, shown alone and remembered', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 700 });
  await page.goto('/');
  const show = (name: string) => page.getByText(name, { exact: true }).click();
  const names = page.locator('.row-link');
  await show('Favorites');
  await expect(page.getByText('Tap the star next to a mountain and it shows up here.')).toBeVisible();
  await page.getByRole('button', { name: 'Pick from all mountains' }).click();

  const star = (name: string) => page.getByRole('button', { name: `Favorite ${name}`, exact: true });
  await star('Vail').click();
  await expect(star('Vail')).toHaveAttribute('aria-pressed', 'true');
  await expect(page).toHaveURL('/');
  await row(page, 'Mammoth Mountain').getByRole('link').click();
  await star('Mammoth Mountain').click();
  await page.goBack();
  expect(await names.count()).toBeGreaterThan(70);

  await page.getByText('Ikon', { exact: true }).click();
  await show('Favorites');
  await expect(names).toHaveCount(2);
  await expect(page.getByRole('group', { name: 'Pass' })).toHaveCount(0);
  await page.reload();
  await expect(names).toHaveCount(2);

  await star('Vail').click();
  await expect(star('Vail')).toHaveAttribute('aria-pressed', 'false');
  await expect(names).toHaveCount(2);
  await show('All mountains');
  await show('Favorites');
  await expect(names).toHaveText(['Mammoth Mountain']);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
});
