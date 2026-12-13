import { defineConfig } from 'vite';

// `pnpm dev` runs this on :5173 and the Worker (wrangler dev) on :8787.
const worker = 'http://localhost:8787';

export default defineConfig({
  build: {
    outDir: 'dist',
    target: 'es2022',
    assetsInlineLimit: 0,
  },
  server: {
    port: 5173,
    proxy: {
      '/api': worker,
      '/mcp': worker,
    },
  },
});
