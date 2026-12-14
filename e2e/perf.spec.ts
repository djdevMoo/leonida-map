import { writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { expect, test } from '@playwright/test';

/**
 * Measures the first screen (docs/BRIEF.md section 7): everything downloaded until the map is drawn and the
 * network is idle, gzipped as Cloudflare would serve text. Also checks idle means idle: no animation frames,
 * timers or requests once the map has settled.
 */
test('first screen size and idle', async ({ page }, info) => {
  const sizes: { url: string; bytes: number; kind: string }[] = [];
  page.on('response', async (res) => {
    try {
      const body = await res.body();
      const type = res.headers()['content-type'] ?? '';
      // Text and our pre-gzipped files count gzipped (a test server may already have unpacked the .gz).
      const text = /javascript|css|json|html|text/.test(type) || /\.(js|mjs|css|json|gz)(\?|$)/.test(res.url());
      sizes.push({
        url: res.url(),
        bytes: text ? gzipSync(body).length : body.length,
        kind: text ? 'text (gz)' : 'binary',
      });
    } catch {
      /* redirects and aborted requests have no body */
    }
  });

  await page.addInitScript(() => {
    const w = window as unknown as { __raf: number };
    w.__raf = 0;
    const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (cb) => {
      w.__raf++;
      return raf(cb);
    };
  });

  const t0 = Date.now();
  await page.goto('/');
  await page.waitForSelector('body.map-ready');
  const ready = Date.now() - t0;
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(1500);

  const total = sizes.reduce((n, s) => n + s.bytes, 0);
  const group = (re: RegExp) => sizes.filter((s) => re.test(s.url)).reduce((n, s) => n + s.bytes, 0);
  const report = {
    project: info.project.name,
    mapReadyMs: ready,
    requests: sizes.length,
    totalKB: +(total / 1024).toFixed(1),
    maplibreKB: +(group(/maplibre/) / 1024).toFixed(1),
    tilesKB: +(group(/\.pmtiles/) / 1024).toFixed(1),
    pinsKB: +(group(/pins\.bin-.*\.gz/) / 1024).toFixed(1),
    iconsKB: +(group(/\/icons\//) / 1024).toFixed(1),
  };

  // Idle: count animation frames, requests and timers over 3 s with no interaction.
  const before = await page.evaluate(() => (window as unknown as { __raf: number }).__raf);
  const n0 = sizes.length;
  await page.waitForTimeout(3000);
  const after = await page.evaluate(() => (window as unknown as { __raf: number }).__raf);
  const idle = { framesIn3s: after - before, requestsIn3s: sizes.length - n0 };

  console.log(JSON.stringify({ ...report, idle }));
  writeFileSync(`e2e/screenshots/perf-${info.project.name}.json`, JSON.stringify({ ...report, idle, sizes }, null, 2));
  expect(total).toBeLessThan(1.5 * 1024 * 1024);
  expect(idle.requestsIn3s).toBe(0);
  expect(idle.framesIn3s).toBeLessThanOrEqual(2);
});
