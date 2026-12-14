/** The JSON API: one state read and one batched write, both backed by D1. */
import { LIMITS, parseOps, type CustomPin, type Op, type SavedRoute, type State } from '../../shared/api.ts';
import type { Env } from './index.ts';

const IDS_PER_STATEMENT = 90; // D1 allows 100 bound parameters a statement

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store', ...headers } });
}

async function rev(env: Env): Promise<number> {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'rev'").first<{ value: string }>();
  return Number(row?.value ?? 0);
}

export async function getState(request: Request, env: Env): Promise<Response> {
  const r = await rev(env);
  const etag = `"${r}"`;
  if (request.headers.get('if-none-match') === etag) {
    return new Response(null, { status: 304, headers: { etag, 'cache-control': 'no-store' } });
  }
  const [found, notes, pins, routes] = await env.DB.batch([
    env.DB.prepare('SELECT id, state FROM found'),
    env.DB.prepare('SELECT id, text FROM notes'),
    env.DB.prepare('SELECT id, x, y, label, note, updated_at FROM custom_pins ORDER BY created_at'),
    env.DB.prepare('SELECT id, name, stops, mode, updated_at FROM saved_routes ORDER BY updated_at DESC'),
  ]);
  const f = (found!.results ?? []) as { id: string; state: string }[];
  const state: State = {
    rev: r,
    found: f.filter((x) => x.state === 'found').map((x) => x.id),
    archived: f.filter((x) => x.state === 'archived').map((x) => x.id),
    notes: Object.fromEntries(((notes!.results ?? []) as { id: string; text: string }[]).map((n) => [n.id, n.text])),
    pins: (
      (pins!.results ?? []) as (Omit<CustomPin, 'updated' | 'note'> & { note: string | null; updated_at: number })[]
    ).map((p) => ({ id: p.id, x: p.x, y: p.y, label: p.label, note: p.note ?? '', updated: p.updated_at })),
    routes: (
      (routes!.results ?? []) as {
        id: string;
        name: string;
        stops: string;
        mode: SavedRoute['mode'];
        updated_at: number;
      }[]
    ).map((x) => ({
      id: x.id,
      name: x.name,
      stops: JSON.parse(x.stops) as SavedRoute['stops'],
      mode: x.mode,
      updated: x.updated_at,
    })),
  };
  return json(state, 200, { etag });
}

function chunks<T>(a: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < a.length; i += n) out.push(a.slice(i, i + n));
  return out;
}

function statements(env: Env, ops: Op[], now: number): D1PreparedStatement[] {
  const s: D1PreparedStatement[] = [];
  for (const op of ops) {
    switch (op.t) {
      case 'found':
        for (const ids of chunks([...new Set(op.ids)], IDS_PER_STATEMENT)) {
          const marks = ids.map(() => '?').join(',');
          s.push(
            op.found
              ? env.DB.prepare(
                  `INSERT INTO found (id, state, found_at, updated_at) SELECT value, 'found', ${now}, ${now} FROM json_each(?1)
                   WHERE true ON CONFLICT (id) DO UPDATE SET state = 'found', updated_at = excluded.updated_at`,
                ).bind(JSON.stringify(ids))
              : env.DB.prepare(`DELETE FROM found WHERE id IN (${marks})`).bind(...ids),
          );
        }
        break;
      case 'note':
        s.push(
          op.text.trim()
            ? env.DB.prepare(
                'INSERT INTO notes (id, text, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT (id) DO UPDATE SET text = ?2, updated_at = ?3',
              ).bind(op.id, op.text, now)
            : env.DB.prepare('DELETE FROM notes WHERE id = ?1').bind(op.id),
        );
        break;
      case 'pin':
        s.push(
          env.DB.prepare(
            `INSERT INTO custom_pins (id, x, y, label, note, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)
             ON CONFLICT (id) DO UPDATE SET x = ?2, y = ?3, label = ?4, note = ?5, updated_at = ?6`,
          ).bind(op.pin.id, op.pin.x, op.pin.y, op.pin.label.trim(), op.pin.note, now),
        );
        break;
      case 'pin-':
        s.push(env.DB.prepare('DELETE FROM custom_pins WHERE id = ?1').bind(op.id));
        break;
      case 'route':
        s.push(
          env.DB.prepare(
            `INSERT INTO saved_routes (id, name, stops, mode, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?5)
             ON CONFLICT (id) DO UPDATE SET name = ?2, stops = ?3, mode = ?4, updated_at = ?5`,
          ).bind(op.route.id, op.route.name.trim(), JSON.stringify(op.route.stops), op.route.mode, now),
        );
        break;
      case 'route-':
        s.push(env.DB.prepare('DELETE FROM saved_routes WHERE id = ?1').bind(op.id));
        break;
    }
  }
  return s;
}

export async function postOps(request: Request, env: Env, now = Date.now()): Promise<Response> {
  if (!(request.headers.get('content-type') ?? '').startsWith('application/json')) {
    return json({ error: 'Send JSON.' }, 415);
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Bad JSON.' }, 400);
  }
  const ops = parseOps(body);
  if (typeof ops === 'string') return json({ error: ops }, 400);

  const result = await applyOps(env, ops, now);
  return 'error' in result ? json({ error: result.error }, result.status) : json(result);
}

/** Writes checked ops in one batch and bumps the revision, so open maps pick the change up on their next sync. */
export async function applyOps(
  env: Env,
  ops: Op[],
  now = Date.now(),
): Promise<{ rev: number } | { error: string; status: number }> {
  if (ops.some((o) => o.t === 'pin' || o.t === 'route')) {
    const counts = await env.DB.prepare(
      'SELECT (SELECT count(*) FROM custom_pins) AS pins, (SELECT count(*) FROM saved_routes) AS routes',
    ).first<{ pins: number; routes: number }>();
    if ((counts?.pins ?? 0) >= LIMITS.pins && ops.some((o) => o.t === 'pin'))
      return { error: `Up to ${LIMITS.pins} pins.`, status: 409 };
    if ((counts?.routes ?? 0) >= LIMITS.routes && ops.some((o) => o.t === 'route'))
      return { error: `Up to ${LIMITS.routes} saved routes.`, status: 409 };
  }

  const results = await env.DB.batch([
    ...statements(env, ops, now),
    env.DB.prepare("UPDATE settings SET value = CAST(value AS INTEGER) + 1 WHERE key = 'rev' RETURNING value"),
  ]);
  return { rev: Number((results.at(-1)?.results?.[0] as { value: string } | undefined)?.value ?? 0) };
}
