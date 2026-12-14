import { expect, test, type Page } from '@playwright/test';

const SHOTS = 'e2e/screenshots';

async function open(page: Page, path: string) {
  await page.goto(path);
  await page.waitForSelector('body.map-ready');
  await expect(page.locator('.route-summary strong')).toBeVisible({ timeout: 15_000 });
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(1200);
}

// The brief's Port Gellhorn test routes (docs/BRIEF.md section 4), drawn for the owner to look at.
for (const [name, stops] of [
  ['delights-to-starlet', 'nightclub-002,safehouse-003'],
  ['delights-to-axiom-jump', 'nightclub-002,stunt-jump-024'],
  ['starlet-to-jada-card', 'safehouse-003,collectible-card-029'],
  ['i404-through-port-gellhorn', 'p:315.2:409.1,p:312.8:470.1'],
] as const) {
  test(`route ${name}`, async ({ page }, info) => {
    await open(page, `/?stops=${stops}`);
    await expect(page.locator('.step-list li').first()).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/${info.project.name}-route-${name}.png` });
  });
}

test('plan a route from location cards, reorder and optimise', async ({ page }, info) => {
  await page.goto('/?id=nightclub-002');
  await page.waitForSelector('body.map-ready');
  await page.getByRole('button', { name: '＋ Add to route' }).click();
  await expect(page.locator('.stop')).toHaveCount(1);

  // More stops from search: each result gets a ＋ button while a route is being planned.
  const q = page.getByRole('searchbox', { name: 'Search locations' });
  let count = 1;
  for (const [query, name] of [
    ['jada watts gold', /Jada Watts \(Gold\)/],
    ['starlet motel', /^Add Starlet Motel to/],
    ['axiom house stunt', /Axiom House Stunt Jump/],
  ] as const) {
    await q.fill(query);
    await page.locator('.add-stop').and(page.getByRole('button', { name })).first().click();
    await expect(page.locator('.stop')).toHaveCount(++count); // the click clears the search box when it lands
  }
  await expect(page.locator('.stop')).toHaveCount(4);
  const summary = page.locator('.route-summary[data-seconds]');
  await expect(summary).toBeVisible();
  const before = Number(await summary.getAttribute('data-seconds'));

  await page.getByRole('button', { name: '⇅ Best order' }).click();
  await expect(page.locator('.toast')).toContainText(/Reordered|already the quickest/);
  await expect(page.locator('.stop').first()).toContainText('Delights'); // first stop kept by default
  // Best order goes for the quickest route, which isn't always the shortest.
  expect(Number(await summary.getAttribute('data-seconds'))).toBeLessThanOrEqual(before + 1);

  await page.getByRole('radio', { name: 'On foot' }).click();
  await expect(page).toHaveURL(/mode=foot/);
  await expect(page.locator('.route-summary')).toContainText('on foot');

  await page.getByRole('textbox', { name: 'Route name' }).fill('Port Gellhorn loop');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.saved-routes')).toContainText('Port Gellhorn loop');
  await page.screenshot({ path: `${SHOTS}/${info.project.name}-route-planned.png` });
});
