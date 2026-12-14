/**
 * The JSON API between the web app and the Worker (/api/*), shared so both sides agree on shapes and limits.
 * One user: there are no accounts; the passphrase sign-in (worker/src/auth.ts) decides who gets in.
 */

export type RouteMode = 'drive' | 'drive-no-minor' | 'foot';
export const ROUTE_MODES: readonly RouteMode[] = ['drive', 'drive-no-minor', 'foot'];

export interface CustomPin {
  /** 'pin-' + random, made by whoever creates it (so it works offline). */
  id: string;
  x: number;
  y: number;
  label: string;
  note: string;
  updated: number;
}

export interface RouteStop {
  /** Location id, or null for a point on the map. */
  id: string | null;
  x: number;
  y: number;
  name: string;
}

export interface SavedRoute {
  id: string;
  name: string;
  stops: RouteStop[];
  mode: RouteMode;
  updated: number;
}

/** GET /api/state. `rev` goes up by one on every write; send it back as If-None-Match to get a 304. */
export interface State {
  rev: number;
  found: string[];
  /** Found once, but the location left upstream (see `removed.json`). Kept, never deleted. */
  archived: string[];
  notes: Record<string, string>;
  pins: CustomPin[];
  routes: SavedRoute[];
}

/** One write. The app queues these while offline and sends them in order. */
export type Op =
  | { t: 'found'; ids: string[]; found: boolean }
  | { t: 'note'; id: string; text: string }
  | { t: 'pin'; pin: CustomPin }
  | { t: 'pin-'; id: string }
  | { t: 'route'; route: SavedRoute }
  | { t: 'route-'; id: string };

/** POST /api/ops { ops } → { rev }. All or nothing. */
export interface OpsRequest {
  ops: Op[];
}

export const LIMITS = {
  ops: 200,
  idsPerOp: 10_000,
  note: 4000,
  label: 80,
  routeName: 80,
  stops: 200,
  pins: 2000,
  routes: 500,
} as const;

/** Location ids are upstream slugs like `collectible-card-029`; custom pin and route ids are `pin-…` / `route-…`. */
const ID = /^[a-z0-9][a-z0-9_-]{0,95}$/i;
const PIN_ID = /^pin-[a-z0-9]{6,24}$/;
const ROUTE_ID = /^route-[a-z0-9]{6,24}$/;

const isNum = (v: unknown, lo: number, hi: number): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
const isStr = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;

export const isLocationId = (v: unknown): v is string => typeof v === 'string' && ID.test(v);

/** Map units run 0–1024; allow a little slack outside for points dropped at the edge. */
const isCoord = (v: unknown): v is number => isNum(v, -64, 1088);

function validPin(p: unknown): p is CustomPin {
  const o = p as CustomPin;
  return (
    typeof o === 'object' &&
    o !== null &&
    typeof o.id === 'string' &&
    PIN_ID.test(o.id) &&
    isCoord(o.x) &&
    isCoord(o.y) &&
    isStr(o.label, LIMITS.label) &&
    o.label.trim().length > 0 &&
    isStr(o.note, LIMITS.note) &&
    isNum(o.updated, 0, 1e14)
  );
}

function validStop(s: unknown): s is RouteStop {
  const o = s as RouteStop;
  return (
    typeof o === 'object' &&
    o !== null &&
    (o.id === null || isLocationId(o.id)) &&
    isCoord(o.x) &&
    isCoord(o.y) &&
    isStr(o.name, 200)
  );
}

function validRoute(r: unknown): r is SavedRoute {
  const o = r as SavedRoute;
  return (
    typeof o === 'object' &&
    o !== null &&
    typeof o.id === 'string' &&
    ROUTE_ID.test(o.id) &&
    isStr(o.name, LIMITS.routeName) &&
    o.name.trim().length > 0 &&
    ROUTE_MODES.includes(o.mode) &&
    Array.isArray(o.stops) &&
    o.stops.length <= LIMITS.stops &&
    o.stops.every(validStop) &&
    isNum(o.updated, 0, 1e14)
  );
}

/** Checks a request body. Returns the ops, or a short reason it was refused. */
export function parseOps(body: unknown): Op[] | string {
  const ops = (body as OpsRequest | null)?.ops;
  if (!Array.isArray(ops)) return 'ops must be an array';
  if (ops.length === 0 || ops.length > LIMITS.ops) return `send 1 to ${LIMITS.ops} ops`;
  for (const [i, op] of ops.entries()) {
    const bad = (why: string) => `op ${i}: ${why}`;
    switch ((op as Op | null)?.t) {
      case 'found': {
        const o = op as Extract<Op, { t: 'found' }>;
        if (!Array.isArray(o.ids) || o.ids.length > LIMITS.idsPerOp || !o.ids.every(isLocationId))
          return bad('bad ids');
        if (typeof o.found !== 'boolean') return bad('found must be true or false');
        break;
      }
      case 'note': {
        const o = op as Extract<Op, { t: 'note' }>;
        if (!isLocationId(o.id)) return bad('bad id');
        if (!isStr(o.text, LIMITS.note)) return bad(`note text up to ${LIMITS.note} characters`);
        break;
      }
      case 'pin':
        if (!validPin((op as Extract<Op, { t: 'pin' }>).pin)) return bad('bad pin');
        break;
      case 'pin-':
        if (!PIN_ID.test(String((op as Extract<Op, { t: 'pin-' }>).id))) return bad('bad pin id');
        break;
      case 'route':
        if (!validRoute((op as Extract<Op, { t: 'route' }>).route)) return bad('bad route');
        break;
      case 'route-':
        if (!ROUTE_ID.test(String((op as Extract<Op, { t: 'route-' }>).id))) return bad('bad route id');
        break;
      default:
        return bad('unknown op');
    }
  }
  return ops as Op[];
}

/** Random id for a new pin or route, made on the device so it works offline. */
export function newId(prefix: 'pin' | 'route'): string {
  const bytes = crypto.getRandomValues(new Uint8Array(9));
  let s = '';
  for (const b of bytes) s += (b % 36).toString(36);
  return `${prefix}-${s}`;
}
