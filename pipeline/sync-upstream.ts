/**
 * pnpm sync                    copy the pinned upstream commit into data/upstream/ (no-op when already there)
 * pnpm sync --to <sha|latest>  move the pin: show the diff, then ask before writing (--yes skips the question)
 * pnpm sync --check            verify data/upstream/ matches the lock file, without touching the network
 *
 * Copies the data files (public/data/*.json) and the pin icons with their licence (public/icons/).
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { diffLocations, formatDiff } from './lib/diff.ts';
import { LOCK_FILE, UPSTREAM_DIR, readJson, sha256 } from './lib/paths.ts';
import {
  UPSTREAM_FILES,
  UPSTREAM_REPO,
  fetchBytes,
  listUpstreamFiles,
  rawUrl,
  resolveCommit,
  type Location,
  type UpstreamLock,
} from './lib/upstream.ts';

const { values: args } = parseArgs({
  options: {
    to: { type: 'string' },
    yes: { type: 'boolean', default: false },
    check: { type: 'boolean', default: false },
  },
});

function localMatchesLock(lock: UpstreamLock): { ok: boolean; problems: string[] } {
  const problems: string[] = [];
  for (const file of UPSTREAM_FILES) if (!lock.files[file]) problems.push(`${file}: not in lock file`);
  for (const [file, want] of Object.entries(lock.files)) {
    const path = join(UPSTREAM_DIR, file);
    if (!existsSync(path)) problems.push(`${file}: missing`);
    else if (sha256(readFileSync(path)) !== want.sha256) problems.push(`${file}: contents differ from lock`);
  }
  return { ok: problems.length === 0, problems };
}

function readLocalLocations(): Location[] {
  const path = join(UPSTREAM_DIR, 'locations.json');
  return existsSync(path) ? readJson<Location[]>(path) : [];
}

async function confirm(question: string): Promise<boolean> {
  if (args.yes) return true;
  if (!process.stdin.isTTY) {
    console.error('\nNot writing: no terminal to ask in. Re-run with --yes to accept this diff.');
    return false;
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(`${question} [y/N] `);
  rl.close();
  return /^y(es)?$/i.test(answer.trim());
}

async function fetchAll(commit: string, files: string[]): Promise<Map<string, Uint8Array>> {
  const out = new Map<string, Uint8Array>();
  const queue = [...files];
  const worker = async () => {
    for (let f = queue.shift(); f; f = queue.shift()) out.set(f, await fetchBytes(rawUrl(commit, f)));
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  return out;
}

async function main() {
  const lock = existsSync(LOCK_FILE) ? readJson<UpstreamLock>(LOCK_FILE) : null;

  if (args.check) {
    if (!lock) throw new Error('No data/upstream.lock.json.');
    const { ok, problems } = localMatchesLock(lock);
    if (!ok) throw new Error(`data/upstream/ does not match the lock:\n  ${problems.join('\n  ')}`);
    console.log(
      `data/upstream/ matches ${lock.repo}@${lock.commit.slice(0, 12)} (${Object.keys(lock.files).length} files).`,
    );
    return;
  }

  let target: { sha: string; date: string };
  if (args.to) {
    target = await resolveCommit(args.to);
  } else {
    if (!lock) throw new Error('No data/upstream.lock.json: run `pnpm sync --to <sha>` to pin a commit first.');
    target = { sha: lock.commit, date: lock.committed_at };
  }

  const moving = !lock || target.sha !== lock.commit;
  const files = await listUpstreamFiles(target.sha);
  if (!moving && lock && files.every((f) => lock.files[f]) && localMatchesLock(lock).ok) {
    console.log(`Already up to date with ${lock.repo}@${lock.commit.slice(0, 12)} (${lock.committed_at}).`);
    return;
  }

  console.log(
    `${moving ? 'Fetching' : 'Restoring'} ${files.length} files from ${UPSTREAM_REPO}@${target.sha.slice(0, 12)} (${target.date})…`,
  );
  const fetched = await fetchAll(target.sha, files);

  // Same commit: the bytes must match what the lock recorded. A mismatch means something is wrong upstream.
  if (!moving && lock) {
    for (const [file, bytes] of fetched) {
      const want = lock.files[file]?.sha256;
      if (want && sha256(bytes) !== want) {
        throw new Error(`${file} at the pinned commit no longer matches the lock (upstream rewritten?). Stopping.`);
      }
    }
  }

  const changed = files.filter((f) => {
    const path = join(UPSTREAM_DIR, f);
    return !existsSync(path) || sha256(readFileSync(path)) !== sha256(fetched.get(f)!);
  });
  const dropped = Object.keys(lock?.files ?? {}).filter((f) => !files.includes(f));

  const before = readLocalLocations();
  const after = JSON.parse(new TextDecoder().decode(fetched.get('locations.json')!)) as Location[];
  console.log(`\nFiles changed: ${changed.length ? changed.join(', ') : 'none'}`);
  if (dropped.length) console.log(`Files no longer upstream: ${dropped.join(', ')}`);
  if (before.length > 0) console.log(formatDiff(diffLocations(before, after)));
  else console.log(`Locations: ${after.length} (no local copy to compare against)`);

  if (moving && lock && !(await confirm(`\nMove the pin to ${target.sha.slice(0, 12)} and write these files?`))) {
    console.log('Nothing written.');
    process.exitCode = 1;
    return;
  }

  const lockFiles: UpstreamLock['files'] = {};
  for (const f of files) {
    const bytes = fetched.get(f)!;
    const path = join(UPSTREAM_DIR, f);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, bytes);
    lockFiles[f] = { sha256: sha256(bytes), bytes: bytes.length };
  }
  for (const f of dropped) rmSync(join(UPSTREAM_DIR, f), { force: true });
  const newLock: UpstreamLock = {
    repo: UPSTREAM_REPO,
    commit: target.sha,
    committed_at: target.date,
    files: lockFiles,
  };
  writeFileSync(LOCK_FILE, JSON.stringify(newLock, null, 2) + '\n');
  console.log(`\nWrote ${files.length} files to data/upstream/ and updated data/upstream.lock.json.`);
  console.log('Next: pnpm check-data (data/overrides.json is applied by check-data and build-index).');
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
