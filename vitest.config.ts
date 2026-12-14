import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vitest/config';

/** Loads .bin and .txt imports the way wrangler bundles them for the Worker (ArrayBuffer and string). */
const workerData: Plugin = {
  name: 'worker-data',
  enforce: 'pre',
  load(id) {
    if (id.endsWith('.bin')) {
      const b64 = readFileSync(id).toString('base64');
      return `export default Uint8Array.from(atob(${JSON.stringify(b64)}), (c) => c.charCodeAt(0)).buffer;`;
    }
    if (id.endsWith('.txt') || id.endsWith('/data/worker/card.html'))
      return `export default ${JSON.stringify(readFileSync(id, 'utf8'))};`;
  },
};

export default defineConfig({
  plugins: [workerData],
  resolve: {
    alias: { 'cloudflare:workers': fileURLToPath(new URL('./worker/test/cloudflare-workers.ts', import.meta.url)) },
  },
  test: {
    server: { deps: { inline: ['@cloudflare/workers-oauth-provider'] } },
    include: ['**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**', '**/.wrangler/**', 'e2e/**'],
  },
});
