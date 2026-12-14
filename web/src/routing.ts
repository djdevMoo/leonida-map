/**
 * Route planning from the page: talks to the route worker, keeps saved routes (in localStorage until the
 * backend arrives in phase 4) and reads and writes route deep links.
 */
import type { Leg, Mode } from '../../shared/route.ts';

export type { Leg, Mode };

export interface Stop {
  /** Location id, or null for a point dropped on the map. */
  id: string | null;
  x: number;
  y: number;
  name: string;
}

export interface PlanRequest {
  id: number;
  stops: Stop[];
  mode: Mode;
  optimise?: { fixedStart: boolean; fixedEnd: boolean };
}

export type PlanResponse =
  | { id: number; ok: true; order: number[] | null; legs: Leg[]; metres: number; seconds: number; ms: number }
  | { id: number; ok: false; error: string };

export type Plan = Extract<PlanResponse, { ok: true }>;

let worker: Worker | null = null;
let nextId = 1;
const waiting = new Map<number, (r: PlanResponse) => void>();

/** Plans a route. Only the newest request resolves; older ones resolve to null so stale results never draw. */
export function plan(stops: Stop[], mode: Mode, optimise?: PlanRequest['optimise']): Promise<Plan | null> {
  if (!worker) {
    worker = new Worker(new URL('./route.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<PlanResponse>) => {
      waiting.get(e.data.id)?.(e.data);
      waiting.delete(e.data.id);
    };
  }
  const id = nextId++;
  for (const [old, resolve] of waiting) if (old < id) resolve({ id: old, ok: false, error: 'superseded' });
  waiting.clear();
  return new Promise((resolve, reject) => {
    waiting.set(id, (r) => {
      if (r.ok) resolve(r);
      else if (r.error === 'superseded') resolve(null);
      else reject(new Error(r.error));
    });
    worker!.postMessage({ id, stops, mode, ...(optimise ? { optimise } : {}) } satisfies PlanRequest);
  });
}

// --- Saved routes

export interface SavedRoute {
  id: string;
  name: string;
  stops: Stop[];
  mode: Mode;
  saved: string;
}

const KEY = 'leonida.routes';

export function savedRoutes(): SavedRoute[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '[]') as SavedRoute[];
  } catch {
    return [];
  }
}

export function saveRoute(name: string, stops: Stop[], mode: Mode): SavedRoute {
  const r: SavedRoute = {
    id: Math.random().toString(36).slice(2, 10),
    name,
    stops,
    mode,
    saved: new Date().toISOString(),
  };
  localStorage.setItem(KEY, JSON.stringify([r, ...savedRoutes()]));
  return r;
}

export function deleteRoute(id: string) {
  localStorage.setItem(KEY, JSON.stringify(savedRoutes().filter((r) => r.id !== id)));
}

// --- Deep links: ?stops=nightclub-002,p:344.7:403.8&mode=foot  and  ?route=<saved id>

export const MODES: [Mode, string][] = [
  ['drive', 'Drive'],
  ['drive-no-minor', 'No dirt roads'],
  ['foot', 'On foot'],
];

export function encodeStops(stops: Stop[]): string {
  return stops.map((s) => s.id ?? `p:${s.x.toFixed(1)}:${s.y.toFixed(1)}`).join(',');
}

export function decodeStops(text: string, lookup: (id: string) => Stop | null): Stop[] {
  const out: Stop[] = [];
  let pointNo = 0;
  for (const part of text.split(',')) {
    const m = /^p:([\d.]+):([\d.]+)$/.exec(part);
    if (m) out.push({ id: null, x: Number(m[1]), y: Number(m[2]), name: `Map point ${++pointNo}` });
    else {
      const s = lookup(part);
      if (s) out.push(s);
    }
  }
  return out;
}

export function parseMode(v: string | null): Mode {
  return v === 'foot' || v === 'drive-no-minor' ? v : 'drive';
}
