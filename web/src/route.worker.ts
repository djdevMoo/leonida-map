/**
 * Routing off the main thread (docs/BRIEF.md section 7). Loads graph.bin on the first request, then answers
 * plan requests: optional best order, then one leg per pair of consecutive stops.
 */
import { decodeGraph } from '../../shared/graph.ts';
import { Router } from '../../shared/route.ts';
import { fetchGzipped } from './bytes.ts';
import graphUrl from './generated/graph.bin.gz?url';
import type { PlanRequest, PlanResponse } from './routing.ts';

// Typed by hand: the webworker lib would clash with the DOM lib the rest of the app uses.
const scope = self as unknown as {
  onmessage: ((e: MessageEvent<PlanRequest>) => void) | null;
  postMessage(message: unknown): void;
};

let router: Promise<Router> | null = null;
const getRouter = () => (router ??= fetchGzipped(graphUrl).then((b) => new Router(decodeGraph(b))));

scope.onmessage = async (e: MessageEvent<PlanRequest>) => {
  const req = e.data;
  try {
    const r = await getRouter();
    const t0 = performance.now();
    let stops = req.stops;
    let order: number[] | null = null;
    if (req.optimise && stops.length > 2) {
      order = r.order(stops, req.mode, req.optimise);
      stops = order.map((i) => req.stops[i]!);
    }
    const legs = stops.slice(1).map((s, i) => r.route(stops[i]!, s, req.mode, { from: stops[i]!.name, to: s.name }));
    const res: PlanResponse = {
      id: req.id,
      ok: true,
      order,
      legs,
      metres: legs.reduce((a, l) => a + l.metres, 0),
      seconds: legs.reduce((a, l) => a + l.seconds, 0),
      ms: performance.now() - t0,
    };
    scope.postMessage(res);
  } catch (err) {
    scope.postMessage({ id: req.id, ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
