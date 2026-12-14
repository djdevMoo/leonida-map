import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('../..', import.meta.url));
export const at = (...parts: string[]) => join(ROOT, ...parts);

export const UPSTREAM_DIR = at('data/upstream');
export const LOCK_FILE = at('data/upstream.lock.json');
export const OVERRIDES_FILE = at('data/overrides.json');

export function sha256(buf: Uint8Array | string): string {
  return createHash('sha256').update(buf).digest('hex');
}

export function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}
