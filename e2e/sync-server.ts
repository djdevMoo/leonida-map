// Starts the real Worker (wrangler dev) on :8788 with sign-in turned on and an empty local D1, for e2e/sync.spec.ts.
// It serves web/dist, so run `pnpm build` first.
import { spawn, spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const SYNC_PORT = 8788;
export const SYNC_PASSPHRASE = 'e2e passphrase';
const worker = fileURLToPath(new URL('../worker', import.meta.url));
const persist = fileURLToPath(new URL('../.wrangler/e2e', import.meta.url));

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  rmSync(persist, { recursive: true, force: true });
  const opts = { cwd: worker, stdio: 'inherit' as const, shell: true };
  const migrate = spawnSync(
    'pnpm',
    ['exec', 'wrangler', 'd1', 'migrations', 'apply', 'leonida-map', '--local', '--persist-to', persist],
    opts,
  );
  if (migrate.status !== 0) process.exit(migrate.status ?? 1);
  const dev = spawn(
    'pnpm',
    [
      'exec',
      'wrangler',
      'dev',
      '--port',
      String(SYNC_PORT),
      '--persist-to',
      persist,
      '--var',
      `LOGIN_PASSPHRASE:"${SYNC_PASSPHRASE}"`,
      '--var',
      'SESSION_KEY:e2e-session-key-0123456789abcdef0123456789abcdef',
    ],
    opts,
  );
  dev.on('exit', (code) => process.exit(code ?? 0));
}
