// Lighthouse (mobile, simulated throttling) against `vite preview` on :4173, using Playwright's Chromium.
// Usage: pnpm lighthouse <path-to-lighthouse-package>   (with `pnpm --filter web preview` running)
// Lighthouse isn't a dependency (it's large); install it anywhere, e.g. `npx -y lighthouse@12 --version`, and pass
// the folder it landed in. Lighthouse's own Chrome launcher fails on this machine (spawn UNKNOWN), so we drive
// Playwright's Chromium over the debugging port instead.
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';

const lhPath = process.argv[2];
// LH_THROTTLING=devtools applies the slow network and CPU for real instead of simulating them from a fast run.
const throttlingMethod = process.env.LH_THROTTLING ?? 'simulate';
// LH_GPU=1 uses the machine's GPU instead of SwiftShader (software WebGL, far slower than any phone GPU).
const gl = process.env.LH_GPU
  ? ['--use-angle=d3d11', '--ignore-gpu-blocklist', '--enable-gpu']
  : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
if (!lhPath) throw new Error('Pass the path to an installed lighthouse package.');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { default: lighthouse } = (await import(pathToFileURL(`${lhPath}/core/index.js`).href)) as { default: any };
const port = 9333;
const browser = await chromium.launch({
  args: [`--remote-debugging-port=${port}`, ...gl],
});
try {
  const result = await lighthouse('http://localhost:4173/', {
    port,
    output: 'json',
    logLevel: 'error',
    onlyCategories: ['performance', 'accessibility', 'best-practices'],
    formFactor: 'mobile',
    throttlingMethod,
  });
  const r = result.lhr;
  writeFileSync('e2e/screenshots/lighthouse.json', result.report);
  console.log(`throttling ${throttlingMethod}, ${process.env.LH_GPU ? 'GPU' : 'SwiftShader'}`);
  for (const [k, c] of Object.entries<{ score: number }>(r.categories))
    console.log(`${k}: ${Math.round(c.score * 100)}`);
  for (const id of [
    'first-contentful-paint',
    'largest-contentful-paint',
    'speed-index',
    'total-blocking-time',
    'cumulative-layout-shift',
    'interactive',
    'total-byte-weight',
  ])
    console.log(`  ${id}: ${r.audits[id]?.displayValue}`);
  const refs = new Set(r.categories.accessibility.auditRefs.map((a: { id: string }) => a.id));
  const issues = Object.values<{ id: string; score: number | null }>(r.audits).filter(
    (a) => refs.has(a.id) && a.score !== null && a.score < 1,
  );
  console.log('accessibility issues:', issues.map((a) => `${a.id}`).join(', ') || 'none');
} finally {
  await browser.close();
}
