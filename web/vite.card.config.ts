import { defineConfig } from 'vite';

// The Claude map card (web/card/): one script, inlined into a single HTML page by pipeline/build-card.ts.
export default defineConfig({
  build: {
    outDir: 'dist-card',
    target: 'es2022',
    emptyOutDir: true,
    lib: { entry: 'card/main.ts', formats: ['iife'], name: 'LeonidaCard', fileName: () => 'card.js' },
  },
});
