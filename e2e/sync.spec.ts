import { expect, test, type Browser, type Page } from '@playwright/test';
import { SYNC_PASSPHRASE, SYNC_PORT } from './sync-server.ts';

// Phase 4 checks against the real Worker and D1 (wrangler dev, sign-in on): logged-out visits are blocked, and
// progress set on the phone shows on the PC.
const BASE = `http://localhost:${SYNC_PORT}`;
const SHOTS = 'e2e/screenshots';

test.describe.configure({ mode: 'serial' });

test('signed-out visits are blocked', async ({ request, page }) => {
  for (const path of ['/api/state', '/', '/assets/nope.js']) {
    const res = await request.get(`${BASE}${path}`, { maxRedirects: 0 });
    expect([401, 303]).toContain(res.status());
  }
  const ops = await request.post(`${BASE}/api/ops`, {
    data: { ops: [{ t: 'found', ids: ['safehouse-003'], found: true }] },
  });
  expect(ops.status()).toBe(401);

  await page.goto(BASE);
  await expect(page).toHaveURL(`${BASE}/login`);
  await page.getByLabel('Passphrase').fill('wrong one');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert')).toContainText('not right');
  await page.screenshot({ path: `${SHOTS}/sync-login.png` });
});

async function signIn(browser: Browser, device: 'phone' | 'pc'): Promise<Page> {
  const ctx = await browser.newContext(
    device === 'phone'
      ? { viewport: { width: 412, height: 915 }, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true }
      : { viewport: { width: 1440, height: 900 } },
  );
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login`);
  await page.getByLabel('Passphrase').fill(SYNC_PASSPHRASE);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForSelector('body.map-ready');
  await expect(page.locator('.sync-state')).toHaveText(/synced/);
  return page;
}

test('progress, notes, pins and routes set on the phone show on the PC', async ({ browser }) => {
  const phone = await signIn(browser, 'phone');
  const pc = await signIn(browser, 'pc');

  // Phone: mark the Starlet Motel found and leave a note.
  await phone.goto(`${BASE}/?id=safehouse-003`);
  await phone.waitForSelector('body.map-ready');
  await phone.getByRole('button', { name: 'Mark found' }).click();
  await phone.getByRole('textbox', { name: 'Note' }).fill('Room 2, round the back');
  // Phone: import three more by name and id.
  await phone.goto(`${BASE}/`);
  await phone.waitForSelector('body.map-ready');
  await phone.getByRole('button', { name: '⇪ Import progress' }).click();
  await phone
    .getByRole('textbox', { name: 'Names or ids, one per line' })
    .fill('Jack of Hearts card: Jada Watts (Gold)\nnightclub-002\nAxiom House Stunt Jump\nNot a real place');
  await phone.getByRole('button', { name: 'Check list' }).click();
  await expect(phone.locator('.import-summary')).toContainText('3 matched');
  await expect(phone.locator('.import-summary')).toContainText('1 not recognised');
  await phone.getByRole('button', { name: 'Mark 3 found' }).click();
  await expect(phone.locator('.sync-state')).toHaveText(/synced/);
  await expect(phone.locator('.progress strong')).toHaveText('4');
  await phone.screenshot({ path: `${SHOTS}/sync-phone.png` });

  // PC: coming back to the tab fetches what changed.
  await pc.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(pc.locator('.progress strong')).toHaveText('4');
  await pc.goto(`${BASE}/?id=safehouse-003`);
  await pc.waitForSelector('body.map-ready');
  await expect(pc.getByRole('button', { name: '✓ Found' })).toBeVisible();
  await expect(pc.getByRole('textbox', { name: 'Note' })).toHaveValue('Room 2, round the back');

  // PC: drop a pin and save a route; the phone sees both.
  await pc.goto(`${BASE}/?view=4/345/405`);
  await pc.waitForSelector('body.map-ready');
  await pc.getByRole('button', { name: /Drop a pin/ }).click();
  await pc.mouse.click(900, 450);
  await pc.getByRole('textbox', { name: 'Pin name' }).fill('Hidden car');
  await pc.goto(`${BASE}/?stops=safehouse-003,collectible-card-029`);
  await expect(pc.locator('.route-summary strong')).toBeVisible({ timeout: 15_000 });
  await pc.getByRole('textbox', { name: 'Route name' }).fill('Card run');
  await pc.getByRole('button', { name: 'Save' }).click();
  await expect(pc.locator('.sync-state, .saved-routes')).not.toHaveCount(0);
  await expect.poll(() => pc.evaluate(() => localStorage.getItem('leonida.pending'))).toBe('[]');
  await pc.screenshot({ path: `${SHOTS}/sync-pc.png` });

  await phone.reload();
  await phone.waitForSelector('body.map-ready');
  await expect(phone.locator('.sync-state')).toHaveText(/synced/);
  await expect(phone.getByRole('button', { name: /Drop a pin \(1\)/ })).toBeVisible();
  await expect(phone.locator('.route-entry')).toContainText('1 saved');
});
