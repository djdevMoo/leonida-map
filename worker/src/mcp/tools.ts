/**
 * What each MCP tool does (docs/BRIEF.md section 6), as plain functions returning short text for Claude. server.ts
 * registers them with their descriptions and input schemas. Every place a result names carries its area, whether
 * it's confirmed (community entries are not) and a link that opens the map there.
 */
import { LIMITS, newId, parseOps, type Op, type RouteMode, type RouteStop } from '../../../shared/api.ts';
import { thin, type CardData, type CardPlace, type CardRoute } from '../../../shared/card.ts';
import { mapUnitsToMetres } from '../../../shared/coords.ts';
import { NO_AREA, PinFlag } from '../../../shared/pins.ts';
import { WALK_KMH, bestOrder, fmtDuration, fmtMetres, type Leg, type Point } from '../../../shared/route.ts';
import { search as searchPins } from '../../../shared/search.ts';
import { normalise } from '../../../shared/text.ts';
import { applyOps } from '../api.ts';
import type { Env } from '../index.ts';
import { kindByKey, kinds as allKinds, loadDetail, mapData, roads, searchIndex } from './data.ts';

export interface Ctx {
  env: Env;
  /** The site's origin, for links. */
  origin: string;
}

/** A tool's answer: text for Claude, and for tools that show places, what the in-chat map card draws. */
export interface Out {
  text: string;
  card?: CardData;
}

/** Stops whose visiting order is worked out over the roads; more than this are ordered by straight lines. */
export const ROAD_ORDER_MAX = 25;
const MAX_LIST = 50;
/** Places a map card shows at most. */
const CARD_MAX = 400;

// --- Small helpers

const name = (i: number) => searchIndex().names[i] ?? mapData().pins.ids[i]!;
const kindOf = (i: number) => mapData().pins.meta.kinds[mapData().pins.kind[i]!]!;
const typeOf = (i: number) => mapData().pins.meta.types[mapData().pins.type[i]!]!;
const areaOf = (i: number) => {
  const a = mapData().pins.area[i]!;
  return a === NO_AREA ? null : mapData().pins.meta.areas[a]!;
};
const isCommunity = (i: number) => (mapData().pins.flags[i]! & PinFlag.community) !== 0;
const xy = (i: number): Point => ({ x: mapData().x[i]!, y: mapData().y[i]! });
const r1 = (v: number) => Math.round(v * 10) / 10;
const metresToUnits = (m: number) => m / mapUnitsToMetres(1);

function link(ctx: Ctx, params: Record<string, string>): string {
  return `${ctx.origin}/?${new URLSearchParams(params).toString().replaceAll('%2C', ',').replaceAll('%2F', '/')}`;
}

async function foundSet(env: Env): Promise<Set<string>> {
  const rows = await env.DB.prepare("SELECT id FROM found WHERE state = 'found'").all<{ id: string }>();
  return new Set((rows.results ?? []).map((r) => r.id));
}

/** One line about a location: name, type, area, confidence, found state, id and link. */
function line(ctx: Ctx, i: number, found: Set<string>, extra = ''): string {
  const id = mapData().pins.ids[i]!;
  const bits = [
    typeOf(i),
    areaOf(i) ?? 'no area',
    isCommunity(i) ? 'community entry, unconfirmed' : 'confirmed',
    found.has(id) ? 'FOUND' : 'not found yet',
  ];
  return `- ${name(i)}${extra ? ` (${extra})` : ''}: ${bits.join(' · ')}\n  id ${id} · ${link(ctx, { id })}`;
}

// --- Card pieces

function cardPlace(i: number, found: Set<string>, n?: number): CardPlace {
  const id = mapData().pins.ids[i]!;
  const p: CardPlace = {
    id,
    name: name(i),
    sub: `${typeOf(i)} · ${areaOf(i) ?? 'no area'}`,
    x: r1(mapData().x[i]!),
    y: r1(mapData().y[i]!),
    colour: kindByKey.get(kindOf(i))?.colour ?? '#ffffff',
    community: isCommunity(i),
    found: found.has(id),
  };
  if (n !== undefined) p.n = n;
  return p;
}

function placeCard(p: Place, found: Set<string>, n?: number): CardPlace {
  if (p.i !== undefined) return cardPlace(p.i, found, n);
  const out: CardPlace = {
    id: `p:${r1(p.x)}:${r1(p.y)}`,
    name: p.name,
    sub: p.how,
    x: r1(p.x),
    y: r1(p.y),
    colour: '#ffffff',
    community: false,
    found: false,
    point: true,
  };
  if (n !== undefined) out.n = n;
  return out;
}

/** A leg's road line and its walks (or the straight line, when no road connects). */
function legShape(leg: Leg): Pick<CardRoute, 'lines' | 'hops'> {
  return {
    lines: leg.line.length > 1 ? [thin(leg.line)] : [],
    hops: [leg.walkStart, leg.walkEnd].filter((w): w is [number, number][] => Boolean(w)).map((w) => thin(w)),
  };
}

/** Kind keys from what Claude passed: keys ("flamingo"), display names ("Cocaine flamingos") or near enough. */
function resolveKinds(input: string[] | undefined): { keys: Set<string> | null; unknown: string[] } {
  if (!input?.length) return { keys: null, unknown: [] };
  const keys = new Set<string>();
  const unknown: string[] = [];
  for (const raw of input) {
    const q = normalise(raw);
    const singular = q.replace(/s$/, '');
    const hit = allKinds.filter((k) => {
      const n = normalise(k.name);
      return k.key === q || k.key === singular || n === q || n.includes(singular);
    });
    if (hit.length) for (const k of hit) keys.add(k.key);
    else unknown.push(raw);
  }
  return { keys, unknown };
}

function resolveArea(input: string | undefined): { area: number | null; unknown?: string } {
  if (!input) return { area: null };
  const areas = mapData().pins.meta.areas;
  const q = normalise(input);
  let a = areas.findIndex((x) => normalise(x) === q);
  if (a < 0) a = areas.findIndex((x) => normalise(x).includes(q));
  return a < 0 ? { area: null, unknown: input } : { area: a };
}

function matches(i: number, keys: Set<string> | null, area: number | null, unfound: boolean, found: Set<string>) {
  if (keys && !keys.has(kindOf(i))) return false;
  if (area !== null && mapData().pins.area[i] !== area) return false;
  if (unfound && found.has(mapData().pins.ids[i]!)) return false;
  return true;
}

function filterNotes(unknownKinds: string[], unknownArea?: string): string {
  const out: string[] = [];
  if (unknownKinds.length) out.push(`Unknown kind(s): ${unknownKinds.join(', ')}. Call kinds() for the list.`);
  if (unknownArea) out.push(`Unknown area "${unknownArea}". Call areas() for the list.`);
  return out.join('\n');
}

// --- Places from text

export interface Place extends Point {
  /** Pin index when the place is a location. */
  i?: number;
  name: string;
  how: string;
}

/** A location id, a custom pin id, "x,y" in map units, or a name to search for. */
export async function resolvePlace(ctx: Ctx, text: string): Promise<Place | string> {
  const t = text.trim();
  const d = mapData();
  const i = d.byId.get(t);
  if (i !== undefined) return { i, ...xy(i), name: name(i), how: `location ${t}` };
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)\s*$/.exec(t);
  if (m) {
    const p = { x: Number(m[1]), y: Number(m[2]) };
    if (p.x < 0 || p.x > 1024 || p.y < 0 || p.y > 1024) return `"${t}" is off the map: x and y run from 0 to 1024.`;
    return { ...p, name: `map point ${r1(p.x)}, ${r1(p.y)}`, how: 'map coordinates' };
  }
  if (/^pin-[a-z0-9]+$/.test(t)) {
    const pin = await ctx.env.DB.prepare('SELECT x, y, label FROM custom_pins WHERE id = ?1')
      .bind(t)
      .first<{ x: number; y: number; label: string }>();
    if (pin) return { x: pin.x, y: pin.y, name: pin.label, how: `the user's pin ${t}` };
  }
  const index = searchIndex();
  const whole = normalise(t);
  const exact = index.nameNorm.findIndex((n) => n === whole);
  if (exact >= 0) return { i: exact, ...xy(exact), name: name(exact), how: `name match (id ${d.pins.ids[exact]})` };
  const place = index.places.find((p) => normalise(p.n) === whole);
  if (place) return { x: place.x, y: place.y, name: place.n, how: 'named place on the map' };
  const res = searchPins(d.pins, index, t, 1);
  const top = res.locations[0];
  if (top !== undefined)
    return { i: top, ...xy(top), name: name(top), how: `best search match (id ${d.pins.ids[top]})` };
  if (res.places[0]) return { x: res.places[0].x, y: res.places[0].y, name: res.places[0].n, how: 'named place' };
  return `Couldn't find "${t}". Try search() first and pass a location id.`;
}

const placeLine = (p: Place) => `${p.name} [${p.how}${p.i !== undefined ? `, ${areaOf(p.i) ?? 'no area'}` : ''}]`;

const stopParam = (p: Place) =>
  p.i !== undefined ? mapData().pins.ids[p.i]! : `p:${p.x.toFixed(1)}:${p.y.toFixed(1)}`;

// --- Tools

export async function searchTool(
  ctx: Ctx,
  a: { query?: string; kinds?: string[]; area?: string; unfound_only?: boolean; limit?: number },
): Promise<string | Out> {
  const d = mapData();
  const limit = Math.min(a.limit ?? 10, MAX_LIST);
  const { keys, unknown } = resolveKinds(a.kinds);
  const area = resolveArea(a.area);
  const found = await foundSet(ctx.env);
  const notes = filterNotes(unknown, area.unknown);
  if (unknown.length && !keys?.size) return notes;

  let hits: number[];
  if (a.query?.trim()) {
    hits = searchPins(d.pins, searchIndex(), a.query, d.pins.meta.count).locations;
  } else {
    if (!keys && area.area === null) return 'Give a query, or kinds and/or an area to list.';
    hits = [...d.pins.ids.keys()].sort((x, y) => name(x).localeCompare(name(y)));
  }
  hits = hits.filter((i) => matches(i, keys, area.area, Boolean(a.unfound_only), found));
  const head = `${hits.length} match${hits.length === 1 ? '' : 'es'}${hits.length > limit ? `, showing ${limit}` : ''}.${hits.length > limit && hits.length <= CARD_MAX ? ` The map card shows all ${hits.length}.` : ''}`;
  const list = hits.slice(0, limit).map((i) => line(ctx, i, found));
  const all =
    hits.length > 1 && hits.length <= 400
      ? `\nAll of them on the map: ${link(ctx, {
          ids: hits
            .slice(0, 400)
            .map((i) => d.pins.ids[i]!)
            .join(','),
        })}`
      : '';
  const text = [notes, head, ...list, all].filter(Boolean).join('\n');
  if (!hits.length) return text;
  const shown = hits.slice(0, CARD_MAX);
  const what = [a.query?.trim(), a.kinds?.join(', '), a.area].filter(Boolean).join(' · ');
  return {
    text,
    card: {
      title: `${hits.length} result${hits.length === 1 ? '' : 's'}${what ? `: ${what}` : ''}`,
      places: shown.map((i) => cardPlace(i, found)),
      link: link(ctx, { ids: shown.map((i) => d.pins.ids[i]!).join(',') }),
    },
  };
}

export async function getLocationTool(ctx: Ctx, a: { id: string }): Promise<string> {
  const d = mapData();
  const i = d.byId.get(a.id.trim());
  if (i === undefined) return `No location with id "${a.id}". Use search() to find ids.`;
  const id = d.pins.ids[i]!;
  const [detail, note, found] = await Promise.all([
    loadDetail(ctx.env.ASSETS, ctx.origin, i),
    ctx.env.DB.prepare('SELECT text FROM notes WHERE id = ?1').bind(id).first<{ text: string }>(),
    ctx.env.DB.prepare('SELECT state, found_at FROM found WHERE id = ?1')
      .bind(id)
      .first<{ state: string; found_at: number }>(),
  ]);
  const out = [
    `${name(i)} (id ${id})`,
    `Type: ${typeOf(i)} · kind ${kindOf(i)} (${kindByKey.get(kindOf(i))?.name ?? kindOf(i)})`,
    `Area: ${areaOf(i) ?? 'none'}${detail?.area_guessed ? ' (guessed from the position)' : ''}`,
    `Confidence: ${isCommunity(i) ? 'community entry, not confirmed in the game data' : 'confirmed'}`,
    `Position: x ${r1(d.x[i]!)}, y ${r1(d.y[i]!)} (map units, 0–1024)`,
    `Found: ${found?.state === 'found' ? `yes, since ${new Date(found.found_at).toISOString().slice(0, 10)}` : 'no'}`,
  ];
  if (detail?.edition) out.push(`Edition: ${detail.edition}`);
  if (detail?.summary) out.push(`Description: ${detail.summary}`);
  for (const [k, v] of detail?.facts ?? []) out.push(`${k}: ${v}`);
  if (detail?.note) out.push(`Data note: ${detail.note}`);
  out.push(`User's note: ${note?.text ?? '(none)'}`);
  out.push(`Map: ${link(ctx, { id })}`);
  return out.join('\n');
}

export async function nearbyTool(
  ctx: Ctx,
  a: { from: string; kinds?: string[]; radius_m?: number; unfound_only?: boolean; limit?: number },
): Promise<string | Out> {
  const from = await resolvePlace(ctx, a.from);
  if (typeof from === 'string') return from;
  const d = mapData();
  const limit = Math.min(a.limit ?? 5, 20);
  const { keys, unknown } = resolveKinds(a.kinds);
  const notes = filterNotes(unknown);
  if (unknown.length && !keys?.size) return notes;
  const found = await foundSet(ctx.env);
  const radius = a.radius_m ? metresToUnits(a.radius_m) : Infinity;

  // Road distance is never less than the straight line, so look at the nearest by straight line, and widen until
  // nothing further out could beat the ones found.
  const pool = [...d.pins.ids.keys()]
    .filter((i) => i !== from.i && matches(i, keys, null, Boolean(a.unfound_only), found))
    .map((i) => ({ i, straight: Math.hypot(d.x[i]! - from.x, d.y[i]! - from.y) }))
    .filter((c) => c.straight <= radius)
    .sort((p, q) => p.straight - q.straight);
  if (!pool.length) return [notes, 'Nothing matches near there.'].filter(Boolean).join('\n');

  const router = roads();
  // Walking pace on every road, so a search's seconds measure road distance.
  const unitsPerSecond = metresToUnits(WALK_KMH / 3.6);
  const scored: { i: number; units: number; straight: number }[] = [];
  let taken = 0;
  for (let batch = Math.max(limit * 6, 30); taken < pool.length; batch *= 2) {
    const next = pool.slice(taken, taken + batch);
    taken += next.length;
    const secs = router.costsFrom(
      from,
      next.map((c) => xy(c.i)),
      'foot',
    );
    next.forEach((c, k) => scored.push({ ...c, units: secs[k]! * unitsPerSecond }));
    scored.sort((p, q) => p.units - q.units);
    const kth = scored[Math.min(limit, scored.length) - 1]!.units;
    if (taken >= pool.length || pool[taken]!.straight >= kth) break;
  }
  const inRange = scored.filter((c) => c.units <= radius || (c.units === Infinity && c.straight <= radius));
  const best = inRange.slice(0, limit);
  const out = [
    notes,
    `Nearest to ${placeLine(from)} by road distance:`,
    ...best.map((c) =>
      line(
        ctx,
        c.i,
        found,
        c.units === Infinity
          ? `no road connection, ${fmtMetres(mapUnitsToMetres(c.straight))} in a straight line`
          : `${fmtMetres(mapUnitsToMetres(c.units))} by road, ${fmtMetres(mapUnitsToMetres(c.straight))} straight`,
      ),
    ),
  ];
  if (!best.length) out.push('Nothing within that distance.');
  const text = out.filter(Boolean).join('\n');
  if (!best.length) return text;
  const start = placeCard(from, found);
  return {
    text,
    card: {
      title: `Nearest to ${from.name}`,
      places: [{ ...start, colour: '#ffffff' }, ...best.map((c, k) => cardPlace(c.i, found, k + 1))],
      link: link(ctx, { ids: best.map((c) => d.pins.ids[c.i]!).join(',') }),
    },
  };
}

const MODE_WORDS: Record<RouteMode, string> = {
  drive: 'driving',
  'drive-no-minor': 'driving, avoiding minor roads',
  foot: 'on foot',
};

export async function routeTool(ctx: Ctx, a: { from: string; to: string; mode?: RouteMode }): Promise<string | Out> {
  const mode = a.mode ?? 'drive';
  const from = await resolvePlace(ctx, a.from);
  if (typeof from === 'string') return from;
  const to = await resolvePlace(ctx, a.to);
  if (typeof to === 'string') return to;
  const leg = roads().route(from, to, mode, { from: from.name, to: to.name });
  const out = [
    `From ${placeLine(from)}`,
    `To ${placeLine(to)}`,
    leg.unreachable
      ? `No road connects these; straight line ${fmtMetres(leg.metres)} (about ${fmtDuration(leg.seconds)} on foot).`
      : `${fmtMetres(leg.metres)}, about ${fmtDuration(leg.seconds)} ${MODE_WORDS[mode]}.`,
    'Steps:',
    ...leg.steps.slice(0, 30).map((s, k) => `${k + 1}. ${s.text}`),
  ];
  if (leg.steps.length > 30) out.push(`(${leg.steps.length - 30} more steps on the map)`);
  const mapLink = link(ctx, { stops: `${stopParam(from)},${stopParam(to)}`, mode });
  out.push(`Map: ${mapLink}`);
  out.push('Distances use an assumed scale of 32 m per map unit; times are estimates.');
  const found = await foundSet(ctx.env);
  return {
    text: out.join('\n'),
    card: {
      title: `${from.name} → ${to.name}`,
      places: [placeCard(from, found, 1), placeCard(to, found, 2)],
      route: {
        mode,
        ...legShape(leg),
        summary: leg.unreachable
          ? `No road: ${fmtMetres(leg.metres)} in a straight line`
          : `${fmtMetres(leg.metres)} · about ${fmtDuration(leg.seconds)} ${MODE_WORDS[mode]}`,
      },
      link: mapLink,
    },
  };
}

export async function planRouteTool(
  ctx: Ctx,
  a: {
    stops?: string[];
    kinds?: string[];
    area?: string;
    unfound_only?: boolean;
    start?: string;
    end?: string;
    mode?: RouteMode;
    name?: string;
  },
): Promise<string | Out> {
  const mode = a.mode ?? 'drive';
  const d = mapData();
  const found = await foundSet(ctx.env);
  const places: Place[] = [];
  const problems: string[] = [];
  if (a.stops?.length) {
    for (const s of a.stops) {
      const p = await resolvePlace(ctx, s);
      if (typeof p === 'string') problems.push(p);
      else places.push(p);
    }
  }
  if (a.kinds?.length || a.area) {
    const { keys, unknown } = resolveKinds(a.kinds);
    const area = resolveArea(a.area);
    const note = filterNotes(unknown, area.unknown);
    if (note) return note;
    for (let i = 0; i < d.pins.meta.count; i++)
      if (matches(i, keys, area.area, a.unfound_only ?? true, found))
        places.push({ i, ...xy(i), name: name(i), how: d.pins.ids[i]! });
  }
  // Drop repeats of the same location.
  const seen = new Set<string>();
  const stops = places.filter((p) => {
    const k = stopParam(p);
    return seen.has(k) ? false : (seen.add(k), true);
  });
  const start = a.start ? await resolvePlace(ctx, a.start) : null;
  const end = a.end ? await resolvePlace(ctx, a.end) : null;
  if (typeof start === 'string') return start;
  if (typeof end === 'string') return end;
  const all = [...(start ? [start] : []), ...stops, ...(end ? [end] : [])];
  if (!stops.length) return [...problems, 'No stops to plan: nothing matched.'].join('\n');
  if (all.length > LIMITS.stops)
    return `That's ${all.length} stops; a route holds up to ${LIMITS.stops}. Narrow it down.`;

  const router = roads();
  const byRoad = all.length <= ROAD_ORDER_MAX;
  let order: number[];
  let seconds: number | null = null;
  let cut = 0;
  if (byRoad) {
    const m = router.matrix(all, mode);
    order = bestOrder(all.length, (i, j) => m[i]![j]!, { fixedStart: Boolean(start), fixedEnd: Boolean(end) });
    seconds = 0;
    for (let k = 1; k < order.length; k++) {
      const c = m[order[k - 1]!]![order[k]!]!;
      if (c === Infinity) cut++;
      else seconds += c;
    }
  } else {
    order = bestOrder(all.length, (i, j) => Math.hypot(all[i]!.x - all[j]!.x, all[i]!.y - all[j]!.y), {
      fixedStart: Boolean(start),
      fixedEnd: Boolean(end),
    });
  }
  const ordered = order.map((k) => all[k]!);

  const routeStops: RouteStop[] = ordered.map((p) => ({
    id: p.i !== undefined ? d.pins.ids[p.i]! : null,
    x: r1(p.x),
    y: r1(p.y),
    name: p.name.slice(0, LIMITS.label),
  }));
  const title = (a.name?.trim() || defaultName(a, ordered.length)).slice(0, LIMITS.routeName);
  const id = newId('route');
  const op: Op = { t: 'route', route: { id, name: title, stops: routeStops, mode, updated: Date.now() } };
  const checked = parseOps({ ops: [op] });
  if (typeof checked === 'string') return `Couldn't save the route: ${checked}`;
  const saved = await applyOps(ctx.env, checked);
  if ('error' in saved) return `Couldn't save the route: ${saved.error}`;

  const straight = ordered.slice(1).reduce((s, p, k) => s + Math.hypot(p.x - ordered[k]!.x, p.y - ordered[k]!.y), 0);
  const out = [
    ...problems,
    `Saved "${title}": ${ordered.length} stops, ${MODE_WORDS[mode]}.`,
    seconds !== null
      ? `Order worked out over the roads: about ${fmtDuration(seconds)} in total${cut ? `, plus ${cut} hop${cut === 1 ? '' : 's'} with no road connection (boat, swim or fly)` : ''}.`
      : `Order worked out by straight-line distance (${ordered.length} stops is more than the ${ROAD_ORDER_MAX} ordered over roads here); about ${fmtMetres(mapUnitsToMetres(straight))} in straight lines. Opening the link draws the road route, and its "Best order" button can refine the order over the roads.`,
    'Stops in order:',
    ...ordered
      .slice(0, 60)
      .map(
        (p, k) =>
          `${k + 1}. ${p.name}${p.i !== undefined ? ` (${d.pins.ids[p.i]}) · ${areaOf(p.i) ?? 'no area'} · ${isCommunity(p.i) ? 'community, unconfirmed' : 'confirmed'}` : ''}`,
      ),
  ];
  if (ordered.length > 60) out.push(`… and ${ordered.length - 60} more.`);
  const mapLink = link(ctx, { route: id });
  out.push(`Map: ${mapLink}`);
  return {
    text: out.join('\n'),
    card: {
      title: title,
      places: ordered.map((p, k) => placeCard(p, found, k + 1)),
      route: {
        mode,
        ...tripShape(ordered, mode, byRoad),
        summary:
          seconds !== null
            ? `${ordered.length} stops · about ${fmtDuration(seconds)} ${MODE_WORDS[mode]}`
            : `${ordered.length} stops · straight lines here; the full map draws the roads`,
      },
      link: mapLink,
    },
  };
}

/** Road lines for a trip of up to ROAD_ORDER_MAX stops (one search a leg); straight hops for bigger ones. */
function tripShape(stops: Place[], mode: RouteMode, byRoad: boolean): Pick<CardRoute, 'lines' | 'hops'> {
  const lines: [number, number][][] = [];
  const hops: [number, number][][] = [];
  for (let k = 1; k < stops.length; k++) {
    const a = stops[k - 1]!;
    const b = stops[k]!;
    if (!byRoad) {
      hops.push(
        thin([
          [a.x, a.y],
          [b.x, b.y],
        ]),
      );
      continue;
    }
    const shape = legShape(roads().route(a, b, mode));
    lines.push(...shape.lines);
    hops.push(...shape.hops);
  }
  return { lines, hops };
}

function defaultName(a: { kinds?: string[]; area?: string }, n: number): string {
  const { keys } = resolveKinds(a.kinds);
  const what = keys?.size ? [...keys].map((k) => kindByKey.get(k)?.name ?? k).join(', ') : 'Stops';
  return `${what}${a.area ? ` in ${a.area}` : ''} (${n})`;
}

export async function setFoundTool(ctx: Ctx, a: { ids: string[]; found?: boolean }): Promise<string> {
  const d = mapData();
  const ids = [...new Set(a.ids.map((s) => s.trim()))];
  const known = ids.filter((id) => d.byId.has(id));
  const unknown = ids.filter((id) => !d.byId.has(id));
  if (!known.length) return `None of those ids exist: ${unknown.join(', ')}. Use search() to find ids.`;
  const found = a.found ?? true;
  const checked = parseOps({ ops: [{ t: 'found', ids: known, found }] });
  if (typeof checked === 'string') return checked;
  const saved = await applyOps(ctx.env, checked);
  if ('error' in saved) return saved.error;
  const now = await foundSet(ctx.env);
  const out = [
    `Marked ${known.length} ${found ? 'found' : 'not found'}: ${known
      .slice(0, 20)
      .map((id) => name(d.byId.get(id)!))
      .join(', ')}${known.length > 20 ? ', …' : ''}.`,
  ];
  if (unknown.length) out.push(`Unknown ids skipped: ${unknown.join(', ')}.`);
  // Progress for the kinds touched, and for each area they were in.
  const touched = known.map((id) => d.byId.get(id)!);
  for (const kindKey of new Set(touched.map(kindOf))) {
    const areas = new Set(touched.filter((i) => kindOf(i) === kindKey).map((i) => d.pins.area[i]!));
    const count = (area: number | null) => {
      let total = 0;
      let got = 0;
      for (let i = 0; i < d.pins.meta.count; i++)
        if (kindOf(i) === kindKey && (area === null || d.pins.area[i] === area)) {
          total++;
          if (now.has(d.pins.ids[i]!)) got++;
        }
      return `${got}/${total}`;
    };
    const kindName = kindByKey.get(kindKey)?.name ?? kindKey;
    const parts = [...areas]
      .filter((a) => a !== NO_AREA)
      .map((a) => `${d.pins.meta.areas[a]} ${kindName.toLowerCase()} ${count(a)}`);
    out.push([...parts, `${kindName} overall ${count(null)}`].join('; ') + '.');
  }
  out.push('The map picks this up on its next sync.');
  return out.join('\n');
}

export async function progressTool(ctx: Ctx, a: { kinds?: string[]; area?: string }): Promise<string> {
  const d = mapData();
  const { keys, unknown } = resolveKinds(a.kinds);
  const area = resolveArea(a.area);
  const note = filterNotes(unknown, area.unknown);
  if (unknown.length && !keys?.size) return note;
  const found = await foundSet(ctx.env);
  const counts = new Map<string, { got: number; total: number; community: number }>();
  for (let i = 0; i < d.pins.meta.count; i++) {
    if (!matches(i, keys, area.area, false, found)) continue;
    const k = kindOf(i);
    if (!kindByKey.get(k) && !keys) continue;
    const c = counts.get(k) ?? { got: 0, total: 0, community: 0 };
    c.total++;
    if (found.has(d.pins.ids[i]!)) c.got++;
    if (isCommunity(i)) c.community++;
    counts.set(k, c);
  }
  const where = area.area !== null ? `${d.pins.meta.areas[area.area]} ` : '';
  const rows = [...counts]
    .filter(([k, c]) => keys || c.got > 0 || kindByKey.get(k)?.group !== 'Places')
    .sort((x, y) => y[1].total - x[1].total)
    .map(([k, c]) => {
      const n = kindByKey.get(k)?.name ?? k;
      return `- ${where}${n}: ${c.got}/${c.total}${c.community ? ` (${c.community} community ${c.community === 1 ? 'entry' : 'entries'}, unconfirmed)` : ''}`;
    });
  const got = [...counts.values()].reduce((s, c) => s + c.got, 0);
  const total = [...counts.values()].reduce((s, c) => s + c.total, 0);
  return [note, `Found ${got} of ${total}${where ? ` in ${where.trim()}` : ''}.`, ...rows].filter(Boolean).join('\n');
}

export async function addNoteTool(ctx: Ctx, a: { id: string; text: string }): Promise<string> {
  const id = a.id.trim();
  const d = mapData();
  const isPin = /^pin-[a-z0-9]+$/.test(id);
  if (!d.byId.has(id) && !isPin) return `No location with id "${id}". Use search() to find ids.`;
  if (isPin) {
    const pin = await ctx.env.DB.prepare('SELECT id FROM custom_pins WHERE id = ?1').bind(id).first();
    if (!pin) return `No pin with id "${id}".`;
  }
  const checked = parseOps({ ops: [{ t: 'note', id, text: a.text }] });
  if (typeof checked === 'string') return `Couldn't save the note: ${checked}`;
  const saved = await applyOps(ctx.env, checked);
  if ('error' in saved) return saved.error;
  const what = d.byId.has(id) ? name(d.byId.get(id)!) : id;
  return a.text.trim()
    ? `Note saved on ${what}. ${d.byId.has(id) ? link(ctx, { id }) : ''}`.trim()
    : `Note removed from ${what}.`;
}

export async function addPinTool(ctx: Ctx, a: { x: number; y: number; label: string; note?: string }): Promise<string> {
  if (a.x < 0 || a.x > 1024 || a.y < 0 || a.y > 1024) return 'x and y must be map units from 0 to 1024.';
  const id = newId('pin');
  const checked = parseOps({
    ops: [{ t: 'pin', pin: { id, x: r1(a.x), y: r1(a.y), label: a.label, note: a.note ?? '', updated: Date.now() } }],
  });
  if (typeof checked === 'string') return `Couldn't add the pin: ${checked}`;
  const saved = await applyOps(ctx.env, checked);
  if ('error' in saved) return saved.error;
  return `Pin "${a.label.trim()}" added at ${r1(a.x)}, ${r1(a.y)} (id ${id}). Map: ${link(ctx, { view: `3/${r1(a.x)}/${r1(a.y)}` })}`;
}

export async function showOnMapTool(
  ctx: Ctx,
  a: { ids?: string[]; route_id?: string; view?: { x: number; y: number; zoom?: number } },
): Promise<string | Out> {
  const d = mapData();
  const found = await foundSet(ctx.env);
  if (a.route_id) {
    const r = await ctx.env.DB.prepare('SELECT name, stops, mode FROM saved_routes WHERE id = ?1')
      .bind(a.route_id)
      .first<{ name: string; stops: string; mode: RouteMode }>();
    if (!r) return `No saved route "${a.route_id}".`;
    const mapLink = link(ctx, { route: a.route_id });
    const stops = (JSON.parse(r.stops) as RouteStop[]).map((s): Place =>
      s.id && d.byId.has(s.id)
        ? { i: d.byId.get(s.id)!, ...xy(d.byId.get(s.id)!), name: name(d.byId.get(s.id)!), how: s.id }
        : { x: s.x, y: s.y, name: s.name, how: 'map point' },
    );
    return {
      text: `Route "${r.name}" (${stops.length} stops): ${mapLink}`,
      card: {
        title: r.name,
        places: stops.map((p, k) => placeCard(p, found, k + 1)),
        route: {
          mode: r.mode,
          ...tripShape(stops, r.mode, stops.length <= ROAD_ORDER_MAX),
          summary: `${stops.length} stops · ${MODE_WORDS[r.mode]}`,
        },
        link: mapLink,
      },
    };
  }
  if (a.ids?.length) {
    const ids = a.ids.filter((id) => d.byId.has(id));
    if (!ids.length) return 'None of those ids exist.';
    const mapLink = ids.length === 1 ? link(ctx, { id: ids[0]! }) : link(ctx, { ids: ids.join(',') });
    const first = name(d.byId.get(ids[0]!)!);
    return {
      text: ids.length === 1 ? `${first}: ${mapLink}` : `${ids.length} places: ${mapLink}`,
      card: {
        title: ids.length === 1 ? first : `${ids.length} places`,
        places: ids.slice(0, CARD_MAX).map((id) => cardPlace(d.byId.get(id)!, found)),
        link: mapLink,
      },
    };
  }
  if (a.view) {
    const zoom = Math.max(0, Math.min(6, a.view.zoom ?? 3));
    const mapLink = link(ctx, { view: `${zoom}/${r1(a.view.x)}/${r1(a.view.y)}` });
    return {
      text: `Map: ${mapLink}`,
      card: { title: 'Leonida', places: [], focus: { x: a.view.x, y: a.view.y, zoom }, link: mapLink },
    };
  }
  return 'Give ids, a route_id or a view.';
}

export function areasTool(): string {
  const d = mapData();
  const counts = new Map<number, number>();
  for (let i = 0; i < d.pins.meta.count; i++) counts.set(d.pins.area[i]!, (counts.get(d.pins.area[i]!) ?? 0) + 1);
  const rows = [...counts]
    .filter(([a]) => a !== NO_AREA)
    .sort((x, y) => y[1] - x[1])
    .map(([a, n]) => `- ${d.pins.meta.areas[a]}: ${n} locations`);
  const none = counts.get(NO_AREA);
  return [`${rows.length} areas:`, ...rows, ...(none ? [`(${none} locations have no area)`] : [])].join('\n');
}

export function kindsTool(): string {
  const d = mapData();
  const counts = new Map<string, number>();
  for (let i = 0; i < d.pins.meta.count; i++) counts.set(kindOf(i), (counts.get(kindOf(i)) ?? 0) + 1);
  const groups = new Map<string, string[]>();
  for (const k of allKinds) {
    const n = counts.get(k.key);
    if (!n) continue;
    const list = groups.get(k.group) ?? [];
    list.push(`- ${k.key}: ${k.name} (${n})`);
    groups.set(k.group, list);
  }
  return [...groups].map(([g, list]) => `${g}:\n${list.join('\n')}`).join('\n');
}
