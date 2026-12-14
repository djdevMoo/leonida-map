import { defineConfig } from 'vite';
import { devMedia } from './dev-media.ts';

// `pnpm dev` runs this on :5173 and the Worker (wrangler dev) on :8787.
const worker = 'http://localhost:8787';

export default defineConfig({
  plugins: [devMedia()],
  build: {
    outDir: 'dist',
    target: 'es2022',
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 1200, // MapLibre is one big chunk on purpose: cached immutable, not part of app code
    rolldownOptions: {
      output: {
        // MapLibre gets its own chunk (named so the size check can tell it apart from app code).
        advancedChunks: { groups: [{ name: 'maplibre', test: /node_modules[\\/].*maplibre-gl/ }] },
      },
    },
  },
  // The route worker imports shared code, so it's built as an ES module worker.
  worker: { format: 'es' },
  server: {
    port: 5173,
    proxy: {
      '/api': worker,
      '/mcp': worker,
    },
  },
  preview: { port: 4173 },
});
