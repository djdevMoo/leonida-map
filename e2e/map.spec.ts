import { expect, test, type Page } from '@playwright/test';

const SHOTS = 'e2e/screenshots';

async function open(page: Page, path: string) {
  await page.goto(path);
  await page.waitForSelector('body.map-ready');
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(1200); // let tiles and pin images settle
}

async function expectCredit(page: Page) {
  const credit = page.locator('.credit');
  await expect(credit).toBeVisible();
  await expect(credit.getByRole('link', { name: /Open GTA 6 Map/ })).toHaveAttribute(
    'href',
    'https://github.com/fbritoferreira/gta6',
  );
  await expect(credit.getByRole('link', { name: 'CC BY 4.0' })).toBeVisible();
}

test.describe('acceptance screenshots', () => {
  for (const [name, path] of [
    ['leonida', '/'],
    ['port-gellhorn-z4', '/?view=4/305.8/379.8'],
    ['vice-city-downtown-z5', '/?view=5/503.9/489.7'],
  ] as const) {
    test(name, async ({ page }, info) => {
      await open(page, path);
      await expectCredit(page);
      await page.screenshot({ path: `${SHOTS}/${info.project.name}-${name}.png` });
    });
  }
});

test('deep link ?id= opens the location', async ({ page }, info) => {
  await open(page, '/?id=safehouse-003');
  const card = page.locator('.detail[data-id="safehouse-003"]');
  await expect(card).toBeVisible();
  await expect(card.locator('h2')).toHaveText('Starlet Motel');
  await page.screenshot({ path: `${SHOTS}/${info.project.name}-detail-starlet.png` });
});

test('search finds by name, area and description', async ({ page }, info) => {
  await open(page, '/');
  const q = page.getByRole('searchbox', { name: 'Search locations' });
  await q.click();
  await q.fill('starlet');
  await expect(page.locator('.result-name', { hasText: 'Starlet Motel' }).first()).toBeVisible();

  await q.fill('radio tower');
  await expect(page.locator('.result-name').first()).toBeVisible();

  await q.fill('port gellhorn flamingo');
  await expect(page.locator('.result-name').first()).toContainText(/flamingo/i);
  await expect(page.locator('.result-meta').first()).toContainText('Port Gellhorn');
  await page.screenshot({ path: `${SHOTS}/${info.project.name}-search.png` });
});

test('marking found persists and dims', async ({ page }) => {
  await open(page, '/?id=collectible-card-029');
  const btn = page.locator('.detail .found-btn');
  await btn.click();
  await expect(btn).toHaveText('✓ Found');
  await page.reload();
  await page.waitForSelector('body.map-ready');
  await expect(page.locator('.detail .found-btn')).toHaveText('✓ Found');
  await page.locator('.detail .found-btn').click();
  await expect(page.locator('.detail .found-btn')).toHaveText('Mark found');
});

test('filters and deep links round-trip through the URL', async ({ page }) => {
  await open(page, '/?kinds=flamingo,hoop&district=Port%20Gellhorn&found=unfound');
  await expect(page).toHaveURL(/kinds=flamingo,hoop/);
  await expect(page).toHaveURL(/district=Port/);
  await expect(page).toHaveURL(/found=unfound/);
});

test('pick a district by tapping the map', async ({ page }, info) => {
  test.skip(info.project.name === 'phone', 'same code path; the sheet covers the centre on phones');
  await open(page, '/?view=4/305.8/379.8');
  const box = (await page.locator('#map').boundingBox())!;
  // Try a few spots: a tap that lands on a pin opens the pin instead, which is correct but not this test.
  for (const [fx, fy] of [
    [0.62, 0.55],
    [0.55, 0.62],
    [0.7, 0.45],
    [0.5, 0.5],
  ]) {
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: /Pick on map/ }).click();
    await page.mouse.click(box.x + box.width * fx!, box.y + box.height * fy!);
    if (
      /district=/.test(page.url()) ||
      (await page.waitForURL(/district=/, { timeout: 1500 }).then(
        () => true,
        () => false,
      ))
    )
      break;
  }
  await expect(page).toHaveURL(/district=Port(%20|\+)Gellhorn/);
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${SHOTS}/${info.project.name}-district-pick.png` });
});

test('day map', async ({ page }, info) => {
  await open(page, '/?view=4/305.8/379.8');
  await page.getByRole('button', { name: 'Switch day or night map' }).click();
  await expect(page).toHaveURL(/style=day/);
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(1000);
  await page.screenshot({ path: `${SHOTS}/${info.project.name}-port-gellhorn-day.png` });
});
