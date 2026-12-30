import { createServer, request as httpRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { devices, expect, type Page, test } from '@playwright/test';
import { INVITE_CODE } from './data.ts';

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
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('6″ at Snowbird in the next 24 hours');
  await expect(row(page, 'Snowbird')).toContainText('Next 48 hours: 12″, models range from 6″ to 24″.');
  await expect(row(page, 'Snowbird')).toContainText('64″ deep');
  await expect(row(page, 'Snowbird')).toContainText('9″ past 7 days');
  await expect(row(page, 'Mt. Baker')).toContainText('Old forecast, 20 h ago');
  await expect(row(page, 'Taos Ski Valley')).toContainText('No forecast yet');

  await page.getByRole('link', { name: 'Snowbird', exact: true }).click();
  await expect(page.getByText('6″ at the summit in the next 24 hours')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Next 7 days' })).toBeVisible();
  const past = page.getByRole('region', { name: 'Last 7 days' });
  await expect(past.getByRole('row').nth(1)).toContainText('9″1″<1–2″');
  await expect(past.getByRole('row')).toHaveCount(8);
  await expect(page.getByRole('link', { name: 'Join to get storm alerts' })).toBeVisible();
  await expect(page.getByRole('heading', { name: "Who's in" })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('the Ikon filter hides other mountains and is remembered', async ({ page }) => {
  await page.goto('/');
  await expect(row(page, 'Vail')).toBeVisible();
  await page.getByRole('switch', { name: 'Ikon Pass mountains only' }).click();
  await expect(row(page, 'Vail')).toHaveCount(0);
  await expect(page.locator('.snow-rows > li')).toHaveCount(24);

  await page.reload();
  await expect(row(page, 'Eldora')).toBeVisible();
  await expect(row(page, 'Vail')).toHaveCount(0);
  await page.getByRole('switch', { name: 'Ikon Pass mountains only' }).click();
  await expect(row(page, 'Vail')).toBeVisible();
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

  test('losing the signal does not show them as off', async ({ page }) => {
    await join(page, 'Toni');
    await page.getByRole('button', { name: 'Turn on notifications' }).click();
    await expect(isOn(page)).toBeVisible();
    await page.route('**/api/config', (route) => route.abort());
    await returnToApp(page);
    await expect(page.getByRole('alert')).toContainText('No connection');
    await expect(isOn(page)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Turn off' })).toBeVisible();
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

  await page.getByRole('button', { name: 'Leave Powder Pals' }).click();
  await page.getByRole('button', { name: 'Leave and delete my data' }).click();
  await expect(page.getByRole('heading', { name: 'Join Powder Pals' })).toBeVisible();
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
  await expect(tab.getByRole('heading', { name: 'Add Powder Pals to your home screen' })).toBeVisible();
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
    await caches.match('/api/mountains').then(Boolean),
  ])).toEqual([true, true]);

  server.closeAllConnections();
  await new Promise((done) => server.close(done));
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('6″ at Snowbird in the next 24 hours');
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
