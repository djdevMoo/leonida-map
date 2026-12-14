/**
 * Found state, notes, custom pins and saved routes, synced through the Worker (D1) so phone, PC and Claude share them.
 *
 * Changes apply here at once and wait in a queue (kept in localStorage) until the server takes them, so the app works
 * offline and nothing is lost on a bad connection. The app talks to the server only when something changes, when it
 * comes back online and when the tab becomes visible again: no polling. With no server at all (plain `vite` dev),
 * everything stays on this device.
 */
import {
  newId,
  type CustomPin,
  type Op,
  type RouteMode,
  type RouteStop,
  type SavedRoute,
  type State,
} from '../../shared/api.ts';

export type SyncStatus = 'starting' | 'synced' | 'saving' | 'offline' | 'local' | 'signed-out' | 'error';

const CACHE_KEY = 'leonida.cache';
const PENDING_KEY = 'leonida.pending';
// Phase 2–3 kept these on the device only; they're sent up once, then removed.
const OLD_FOUND = 'leonida.found';
const OLD_NOTES = 'leonida.notes';
const OLD_ROUTES = 'leonida.routes';

const FLUSH_DELAY = 400;
const BATCH = 200;

type Listener = () => void;

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function emptyState(): State {
  return { rev: -1, found: [], archived: [], notes: {}, pins: [], routes: [] };
}

class Store {
  /** What the server last said. */
  private base: State = read<State>(CACHE_KEY, emptyState());
  private pending: Op[] = read<Op[]>(PENDING_KEY, []);
  // The view: base with pending ops applied.
  private found = new Set<string>();
  private notes = new Map<string, string>();
  private pinMap = new Map<string, CustomPin>();
  private routeList: SavedRoute[] = [];

  status: SyncStatus = 'starting';
  /** Bumped whenever that part of the view changes, so the app redraws only what changed. */
  readonly versions = { found: 0, notes: 0, pins: 0, routes: 0 };
  private listeners = new Set<Listener>();
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private busy = false;
  private started = false;

  constructor() {
    this.migrateOldKeys();
    this.rebuild();
  }

  // --- Reads

  isFound(id: string): boolean {
    return this.found.has(id);
  }

  foundIds(): ReadonlySet<string> {
    return this.found;
  }

  note(id: string): string {
    return this.notes.get(id) ?? '';
  }

  pins(): CustomPin[] {
    return [...this.pinMap.values()];
  }

  pin(id: string): CustomPin | undefined {
    return this.pinMap.get(id);
  }

  routes(): SavedRoute[] {
    return this.routeList;
  }

  /** Changes waiting for the server. */
  unsent(): number {
    return this.pending.length;
  }

  // --- Writes

  setFound(ids: string[], found: boolean): void {
    if (ids.length) this.push({ t: 'found', ids, found });
  }

  setNote(id: string, text: string): void {
    this.push({ t: 'note', id, text });
  }

  savePin(p: { id?: string; x: number; y: number; label: string; note?: string }): CustomPin {
    const pin: CustomPin = {
      id: p.id ?? newId('pin'),
      x: p.x,
      y: p.y,
      label: p.label.trim().slice(0, 80) || 'My pin',
      note: p.note ?? '',
      updated: Date.now(),
    };
    this.push({ t: 'pin', pin });
    return pin;
  }

  deletePin(id: string): void {
    this.push({ t: 'pin-', id });
  }

  saveRoute(name: string, stops: RouteStop[], mode: RouteMode, id?: string): SavedRoute {
    const route: SavedRoute = {
      id: id ?? newId('route'),
      name: name.trim().slice(0, 80) || 'Route',
      stops: stops.map(({ id: sid, x, y, name: n }) => ({ id: sid, x, y, name: n.slice(0, 200) })),
      mode,
      updated: Date.now(),
    };
    this.push({ t: 'route', route });
    return route;
  }

  deleteRoute(id: string): void {
    this.push({ t: 'route-', id });
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  // --- Sync

  /** Called once the app is up. */
  start(): void {
    if (this.started) return;
    this.started = true;
    addEventListener('online', () => void this.sync());
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void this.sync();
    });
    void this.sync();
  }

  /** Send what's waiting, then fetch anything new. */
  async sync(): Promise<void> {
    if (this.busy || this.status === 'local') return;
    this.busy = true;
    try {
      await this.flush();
      await this.pull();
    } finally {
      this.busy = false;
    }
    // Changes made while this round was busy: send them now (not after a failure, which waits for a trigger).
    if (this.pending.length && (this.status === 'saving' || this.status === 'synced')) void this.sync();
  }

  private push(op: Op) {
    // Typing saves on every keystroke: keep only the latest unsent change to the same note or pin. Not while a
    // batch is on its way, since that batch may hold the last one.
    const last = this.pending.at(-1);
    if (
      !this.busy &&
      last &&
      ((last.t === 'note' && op.t === 'note' && last.id === op.id) ||
        (last.t === 'pin' && op.t === 'pin' && last.pin.id === op.pin.id))
    )
      this.pending.pop();
    this.pending.push(op);
    this.apply(op);
    this.save();
    this.emit();
    if (this.status === 'local') return;
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      void this.sync();
    }, FLUSH_DELAY);
  }

  private async flush() {
    while (this.pending.length) {
      const batch = this.pending.slice(0, BATCH);
      this.setStatus('saving');
      let res: Response;
      try {
        res = await fetch('/api/ops', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ops: batch }),
        });
      } catch {
        return this.setStatus(navigator.onLine ? 'error' : 'offline');
      }
      if (res.status === 401) return this.setStatus('signed-out');
      if (res.status === 400) {
        // The server will never take these; drop them so the rest can go.
        console.warn('Sync refused some changes:', await res.text());
      } else if (!res.ok) {
        // Never reached a server on this device and none answers now: plain `vite` dev without the Worker.
        return this.base.rev < 0 ? this.goLocal() : this.setStatus('error');
      }
      this.pending.splice(0, batch.length);
      this.save();
    }
  }

  private async pull() {
    let res: Response;
    try {
      res = await fetch('/api/state', {
        headers: this.base.rev >= 0 ? { 'if-none-match': `"${this.base.rev}"` } : {},
      });
    } catch {
      return this.setStatus(navigator.onLine ? 'error' : 'offline');
    }
    if (res.status === 401) return this.setStatus('signed-out');
    if (res.status === 304) return this.setStatus(this.pending.length ? 'saving' : 'synced');
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('json')) {
      return this.base.rev < 0 ? this.goLocal() : this.setStatus('error');
    }
    this.base = (await res.json()) as State;
    this.rebuild();
    this.save();
    this.status = this.pending.length ? 'saving' : 'synced';
    this.emit();
  }

  /** No server answers (plain `vite` dev): keep everything on this device. */
  private goLocal() {
    this.setStatus('local');
  }

  private setStatus(s: SyncStatus) {
    if (this.status === s) return;
    this.status = s;
    this.emit();
  }

  // --- View

  private rebuild() {
    for (const k of ['found', 'notes', 'pins', 'routes'] as const) this.versions[k]++;
    this.found = new Set(this.base.found);
    this.notes = new Map(Object.entries(this.base.notes));
    this.pinMap = new Map(this.base.pins.map((p) => [p.id, p]));
    this.routeList = [...this.base.routes];
    for (const op of this.pending) this.apply(op);
  }

  private apply(op: Op) {
    switch (op.t) {
      case 'found':
        this.versions.found++;
        for (const id of op.ids) {
          if (op.found) this.found.add(id);
          else this.found.delete(id);
        }
        break;
      case 'note':
        this.versions.notes++;
        if (op.text.trim()) this.notes.set(op.id, op.text);
        else this.notes.delete(op.id);
        break;
      case 'pin':
        this.versions.pins++;
        this.pinMap.set(op.pin.id, op.pin);
        break;
      case 'pin-':
        this.versions.pins++;
        this.pinMap.delete(op.id);
        break;
      case 'route':
        this.versions.routes++;
        this.routeList = [op.route, ...this.routeList.filter((r) => r.id !== op.route.id)];
        break;
      case 'route-':
        this.versions.routes++;
        this.routeList = this.routeList.filter((r) => r.id !== op.id);
        break;
    }
  }

  private save() {
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify(this.base));
      localStorage.setItem(PENDING_KEY, JSON.stringify(this.pending));
    } catch {
      // Storage full or blocked: the in-memory view still works for this visit.
    }
  }

  /** Progress saved on this device before sync existed goes up as ordinary changes. */
  private migrateOldKeys() {
    const found = read<string[]>(OLD_FOUND, []);
    const notes = read<Record<string, string>>(OLD_NOTES, {});
    const routes = read<{ name: string; stops: RouteStop[]; mode: RouteMode }[]>(OLD_ROUTES, []);
    if (!found.length && !Object.keys(notes).length && !routes.length) return;
    if (found.length) this.pending.push({ t: 'found', ids: found, found: true });
    for (const [id, text] of Object.entries(notes)) this.pending.push({ t: 'note', id, text });
    for (const r of routes.reverse()) {
      this.pending.push({
        t: 'route',
        route: { id: newId('route'), name: r.name, stops: r.stops, mode: r.mode, updated: Date.now() },
      });
    }
    this.save();
    for (const k of [OLD_FOUND, OLD_NOTES, OLD_ROUTES]) localStorage.removeItem(k);
  }

  private emit() {
    for (const fn of this.listeners) fn();
  }
}

export const store = new Store();
