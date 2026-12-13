/**
 * Loads the pinned upstream data with local corrections applied. Everything downstream
 * (check-data, build-index, later the graph and the Worker) reads locations through here.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { districtAt, type District } from '../../shared/geo.ts';
import { OVERRIDES_FILE, UPSTREAM_DIR, readJson } from './paths.ts';
import type { Location } from './upstream.ts';

export interface Fact {
  label: string;
  value: string;
}

export type AreaSource = 'upstream' | 'district' | 'override' | null;

export interface Entry extends Location {
  /** Area to show and filter on: upstream's own, else the district the point falls in. Original stays in `area`. */
  area_resolved: string | null;
  area_source: AreaSource;
  summary: string;
  facts: Fact[];
  /** The owner's correction note from data/overrides.json, if any. */
  override_note?: string;
  overridden: boolean;
}

export interface Override {
  x?: number;
  y?: number;
  name?: string;
  area?: string;
  note?: string;
}

export interface Category {
  key: string;
  name: string;
  colour: string;
  icon: string;
  group: string;
  pinnable: boolean;
}

export interface Categories {
  groups: string[];
  kinds: Category[];
}

export interface Place {
  id: string;
  kind: string;
  x: number;
  y: number;
  name: string;
  area: string;
  real_life?: string;
  confidence?: string;
  same_as?: string;
}

export interface Removed {
  id: string;
  reason: string;
}

const FACT = /^([A-Z][A-Za-z0-9 '’()/-]{0,39}):\s+(.+)$/;

/** Split a description into prose and `Label: value` facts. Parts are separated by "; ". */
export function parseDescription(description: string | undefined): { summary: string; facts: Fact[] } {
  const facts: Fact[] = [];
  const prose: string[] = [];
  for (const raw of (description ?? '').split(/;\s+/)) {
    const part = raw.trim();
    if (!part) continue;
    const m = FACT.exec(part);
    if (m) facts.push({ label: m[1]!.trim(), value: m[2]!.trim() });
    else prose.push(part);
  }
  return { summary: prose.join('; '), facts };
}

export function readUpstream<T>(file: string): T {
  const path = join(UPSTREAM_DIR, file);
  if (!existsSync(path)) throw new Error(`data/upstream/${file} is missing: run \`pnpm sync\` first.`);
  return readJson<T>(path);
}

export function readOverrides(): Record<string, Override> {
  return existsSync(OVERRIDES_FILE) ? readJson<Record<string, Override>>(OVERRIDES_FILE) : {};
}

export function enrich(locations: Location[], districts: District[], overrides: Record<string, Override>): Entry[] {
  return locations.map((loc) => {
    const o = overrides[loc.id];
    const x = o?.x ?? loc.x;
    const y = o?.y ?? loc.y;
    let area_resolved: string | null = loc.area || null;
    let area_source: AreaSource = area_resolved ? 'upstream' : null;
    if (o?.area) {
      area_resolved = o.area;
      area_source = 'override';
    } else if (!area_resolved) {
      area_resolved = districtAt(x, y, districts);
      area_source = area_resolved ? 'district' : null;
    }
    const entry: Entry = {
      ...loc,
      x,
      y,
      name: o?.name ?? loc.name,
      area_resolved,
      area_source,
      ...parseDescription(loc.description),
      overridden: Boolean(o),
    };
    if (o?.note) entry.override_note = o.note;
    return entry;
  });
}

export function loadAll() {
  const locations = readUpstream<Location[]>('locations.json');
  const districts = readUpstream<District[]>('districts.json');
  const overrides = readOverrides();
  return {
    locations,
    districts,
    overrides,
    entries: enrich(locations, districts, overrides),
    categories: readUpstream<Categories>('categories.json'),
    places: readUpstream<Place[]>('places.json'),
    removed: readUpstream<Removed[]>('removed.json'),
  };
}
