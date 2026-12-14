import { defineConfig, devices } from '@playwright/test';

// Runs against the production build served by `vite preview`, which also serves the base map tiles from
// data/tiles/ (run `pnpm tiles` first) and screenshots from upstream. Run `pnpm build` before `pnpm e2e`.
const gl = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];

export default defineConfig({
  testDir: 'e2e',
  outputDir: 'test-results',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: { baseURL: 'http://localhost:4173', launchOptions: { args: gl } },
  webServer: [
    {
      command: 'pnpm --filter web exec vite preview --port 4173 --strictPort',
      url: 'http://localhost:4173',
      reuseExistingServer: true,
    },
    // The real Worker with sign-in on and an empty D1, for sync.spec.ts (e2e/sync-server.ts).
    {
      command: 'node e2e/sync-server.ts',
      url: 'http://localhost:8788/api/health',
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
  projects: [
    {
      name: 'desktop',
      testIgnore: /sync\.spec/,
      use: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
    },
    {
      name: 'phone',
      testIgnore: /sync\.spec/,
      use: { ...devices['Pixel 7'], browserName: 'chromium', launchOptions: { args: gl } },
    },
    // Makes its own phone and PC browsers.
    { name: 'sync', testMatch: /sync\.spec/ },
  ],
});
