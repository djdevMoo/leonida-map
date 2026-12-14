import { NO_AREA, PinFlag } from '../../shared/pins.ts';
import { categories, type Category } from './data.ts';
import type { Data } from './data.ts';
import { store } from './store.ts';

export type FoundFilter = 'all' | 'unfound' | 'found';
export type ConfidenceFilter = 'all' | 'confirmed' | 'community';

export interface Filters {
  kinds: Set<string>;
  found: FoundFilter;
  confidence: ConfidenceFilter;
  /** Show Ultimate Edition-only locations. */
  ultimate: boolean;
  district: string | null;
}

export interface View {
  zoom: number; // app zoom (see shared/projection.ts)
  x: number;
  y: number;
}

/** Categories present in the data, in categories.json order. */
export function presentKinds(data: Data): Category[] {
  const present = new Set(data.pins.meta.kinds);
  return categories.kinds.filter((k) => present.has(k.key));
}

/** Default: every pinnable kind (upstream marks shops, food, transport and other "Places" as not pinnable). */
export function defaultKinds(data: Data): Set<string> {
  return new Set(
    presentKinds(data)
      .filter((k) => k.pinnable)
      .map((k) => k.key),
  );
}

export function defaultFilters(data: Data): Filters {
  return { kinds: defaultKinds(data), found: 'all', confidence: 'all', ultimate: true, district: null };
}

/** Pin indexes that pass the filters. */
export function visibleIndexes(data: Data, f: Filters): number[] {
  const { pins } = data;
  const kindOk = pins.meta.kinds.map((k) => f.kinds.has(k));
  const areaIx = f.district ? pins.meta.areas.indexOf(f.district) : -1;
  const found = store.foundIds();
  const out: number[] = [];
  for (let i = 0; i < pins.meta.count; i++) {
    if (!kindOk[pins.kind[i]!]) continue;
    const flags = pins.flags[i]!;
    if (f.confidence === 'confirmed' && flags & PinFlag.community) continue;
    if (f.confidence === 'community' && !(flags & PinFlag.community)) continue;
    if (!f.ultimate && flags & PinFlag.ultimate) continue;
    if (f.district && (areaIx < 0 || pins.area[i] === NO_AREA || pins.area[i] !== areaIx)) continue;
    if (f.found !== 'all') {
      const isFound = found.has(pins.ids[i]!);
      if (f.found === 'unfound' ? isFound : !isFound) continue;
    }
    out.push(i);
  }
  return out;
}

// --- Deep links: /?id= ?ids= ?q= ?view=z/x/y ?kinds= ?district= ?found= ?confidence= ?ultimate=0 ?style=day
// Routes: ?stops=a,b,p:x:y &mode=foot, or ?route=<saved id> (see routing.ts).

export interface UrlState {
  id: string | null;
  ids: string[];
  q: string;
  view: View | null;
  filters: Filters;
  style: 'night' | 'day';
  /** Current route, written back as ?stops=…&mode=… (read by the app via routing.ts). */
  route?: { stops: string; mode: string } | null;
}

export function readUrl(data: Data, search = location.search): UrlState {
  const p = new URLSearchParams(search);
  const filters = defaultFilters(data);
  const kinds = p.get('kinds');
  if (kinds) {
    const valid = new Set(data.pins.meta.kinds);
    const wanted = kinds.split(',').filter((k) => valid.has(k));
    if (wanted.length) filters.kinds = new Set(wanted);
  }
  const found = p.get('found');
  if (found === 'unfound' || found === 'found') filters.found = found;
  const conf = p.get('confidence');
  if (conf === 'confirmed' || conf === 'community') filters.confidence = conf;
  if (p.get('ultimate') === '0') filters.ultimate = false;
  const district = p.get('district');
  if (district && data.pins.meta.areas.includes(district)) filters.district = district;

  let view: View | null = null;
  const m = /^(-?[\d.]+)\/([\d.]+)\/([\d.]+)$/.exec(p.get('view') ?? '');
  if (m) view = { zoom: Number(m[1]), x: Number(m[2]), y: Number(m[3]) };

  const id = p.get('id');
  return {
    id: id && data.index.has(id) ? id : null,
    ids: (p.get('ids') ?? '').split(',').filter((x) => data.index.has(x)),
    q: p.get('q') ?? '',
    view,
    filters,
    style: p.get('style') === 'day' ? 'day' : 'night',
  };
}

export function writeUrl(data: Data, s: UrlState): void {
  const p = new URLSearchParams();
  if (s.id) p.set('id', s.id);
  if (s.ids.length) p.set('ids', s.ids.join(','));
  if (s.q) p.set('q', s.q);
  const def = defaultKinds(data);
  const sameKinds = def.size === s.filters.kinds.size && [...def].every((k) => s.filters.kinds.has(k));
  if (!sameKinds) p.set('kinds', [...s.filters.kinds].sort().join(','));
  if (s.filters.found !== 'all') p.set('found', s.filters.found);
  if (s.filters.confidence !== 'all') p.set('confidence', s.filters.confidence);
  if (!s.filters.ultimate) p.set('ultimate', '0');
  if (s.filters.district) p.set('district', s.filters.district);
  if (s.style === 'day') p.set('style', 'day');
  if (s.route) {
    p.set('stops', s.route.stops);
    if (s.route.mode !== 'drive') p.set('mode', s.route.mode);
  }
  if (s.view) p.set('view', `${s.view.zoom.toFixed(2)}/${s.view.x.toFixed(1)}/${s.view.y.toFixed(1)}`);
  const qs = p.toString().replace(/%2C/g, ',').replace(/%2F/g, '/').replace(/%3A/g, ':');
  history.replaceState(null, '', qs ? `?${qs}` : location.pathname);
}
