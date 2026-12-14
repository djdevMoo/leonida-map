/**
 * pnpm card: builds the map card Claude shows in chats (web/card/) into one HTML page with everything inline, at
 * data/worker/card.html, which the Worker serves as an MCP Apps resource (worker/src/mcp/card.ts). The page gets
 * its settings (site origin, base map archive) when it's served.
 */
import { execSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { at } from './lib/paths.ts';

execSync('pnpm exec vite build -c vite.card.config.ts --logLevel warn', { cwd: at('web'), stdio: 'inherit' });
// A "</script" inside the code would end the inline script early.
const js = readFileSync(at('web/dist-card/card.js'), 'utf8').replaceAll('</script', '<\\/script');
const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Leonida Map</title></head><body><div id="app"></div>
<script>window.__LEONIDA_CARD__=/*CONFIG*/null;</script>
<script>${js}</script></body></html>
`;
mkdirSync(at('data/worker'), { recursive: true });
writeFileSync(at('data/worker/card.html'), html);
const gz = gzipSync(html, { level: 9 }).length;
console.log(`Card: data/worker/card.html ${(html.length / 1024).toFixed(1)} KB, ${(gz / 1024).toFixed(1)} KB gz`);
