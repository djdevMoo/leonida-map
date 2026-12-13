/** The upstream source: Open GTA 6 Map (github.com/fbritoferreira/gta6), CC BY 4.0. */

export const UPSTREAM_REPO = 'fbritoferreira/gta6';
export const UPSTREAM_DATA_PATH = 'public/data';

/** Data files copied into data/upstream/. Tiles and icons are handled separately; upstream's screenshots aren't used. */
export const UPSTREAM_FILES = [
  'locations.json',
  'roads.json',
  'places.json',
  'categories.json',
  'districts.json',
  'labels.json',
  'land.json',
  'surface.json',
  'rails.json',
  'routes.json',
  'removed.json',
] as const;

export type UpstreamFile = (typeof UPSTREAM_FILES)[number];

/** Pin icons (Lucide glyphs, ISC) are copied too, with their licence, into data/upstream/icons/. */
export const UPSTREAM_ICON_DIR = 'public/icons/pins';
export const UPSTREAM_ICON_LICENSE = 'public/icons/LICENSE';

export interface UpstreamLock {
  repo: string;
  commit: string;
  committed_at: string;
  /** Keyed by path under data/upstream/ (e.g. "locations.json", "icons/pins/atm.webp"). */
  files: Record<string, { sha256: string; bytes: number }>;
}

/** Map a path under data/upstream/ to its path in the upstream repo. */
export function remotePath(local: string): string {
  return local.startsWith('icons/') ? `public/${local}` : `${UPSTREAM_DATA_PATH}/${local}`;
}

/** Every file to copy at a commit: the data files, plus the pin icons and their licence. */
export async function listUpstreamFiles(commit: string): Promise<string[]> {
  const res = await fetch(`https://api.github.com/repos/${UPSTREAM_REPO}/git/trees/${commit}?recursive=1`, {
    headers: { accept: 'application/vnd.github+json', 'user-agent': 'leonida-map-sync' },
  });
  if (!res.ok) throw new Error(`Could not list upstream files at ${commit}: ${res.status} ${res.statusText}`);
  const body = (await res.json()) as { tree: { path: string; type: string }[]; truncated: boolean };
  if (body.truncated) throw new Error('Upstream tree listing was truncated.');
  const icons = body.tree
    .filter((t) => t.type === 'blob' && t.path.startsWith(`${UPSTREAM_ICON_DIR}/`) && t.path.endsWith('.webp'))
    .map((t) => t.path.slice('public/'.length));
  return [...UPSTREAM_FILES, ...icons.sort(), UPSTREAM_ICON_LICENSE.slice('public/'.length)];
}

export interface Location {
  id: string;
  kind: string;
  type: string;
  x: number;
  y: number;
  name: string;
  description?: string;
  screenshot?: string;
  area?: string;
  region?: string;
  confidence?: string;
  source_urls?: string[];
  edition?: string;
  [key: string]: unknown;
}

export function rawUrl(commit: string, local: string): string {
  return `https://raw.githubusercontent.com/${UPSTREAM_REPO}/${commit}/${remotePath(local)}`;
}

export async function fetchBytes(url: string): Promise<Uint8Array> {
  const res = await fetch(url, { headers: { 'user-agent': 'leonida-map-sync' } });
  if (!res.ok) throw new Error(`GET ${url} failed: ${res.status} ${res.statusText}`);
  return new Uint8Array(await res.arrayBuffer());
}

/** Resolve a ref (sha, branch or "latest") to a full commit sha and its date, via the GitHub API. */
export async function resolveCommit(ref: string): Promise<{ sha: string; date: string }> {
  const target = ref === 'latest' ? 'HEAD' : ref;
  const res = await fetch(`https://api.github.com/repos/${UPSTREAM_REPO}/commits/${target}`, {
    headers: { accept: 'application/vnd.github+json', 'user-agent': 'leonida-map-sync' },
  });
  if (!res.ok) throw new Error(`Could not resolve upstream ref "${ref}": ${res.status} ${res.statusText}`);
  const body = (await res.json()) as { sha: string; commit: { committer: { date: string } } };
  return { sha: body.sha, date: body.commit.committer.date };
}
