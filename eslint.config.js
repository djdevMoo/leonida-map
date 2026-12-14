import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';

export default defineConfig(
  {
    ignores: [
      '**/dist/**',
      '**/dist-card/**',
      '**/node_modules/**',
      '**/.wrangler/**',
      'data/upstream/**',
      'coverage/**',
      'web/src/generated/**',
    ],
  },
  js.configs.recommended,
  tseslint.configs.recommended,
);
