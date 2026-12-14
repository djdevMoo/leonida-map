/**
 * Route planning from the page: talks to the route worker and reads and writes route deep links.
 * Saved routes live in the store (synced).
 */
import type { RouteStop, SavedRoute } from '../../shared/api.ts';
import type { Leg, Mode } from '../../shared/route.ts';

export type { Leg, Mode };

/** A stop: a location id, or null for a point dropped on the map. */
export type Stop = RouteStop;
export type { SavedRoute };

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
