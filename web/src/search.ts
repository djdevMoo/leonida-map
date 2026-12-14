/**
 * Fuzzy search over name, type, kind, area and description. The index (search.json) loads on first use.
 * Every query word must match somewhere; name matches score highest, then type and kind, area, description.
 */
import { NO_AREA } from '../../shared/pins.ts';
import { normalise, tokens } from '../../shared/text.ts';
import searchUrl from './generated/search.json?url';
import { categoryByKey, type Data } from './data.ts';

interface SearchFile {
  names: string[];
  terms: string[];
  postings: number[][];
  places: { n: string; k: string; a: string; x: number; y: number; c?: string }[];
}

export interface Index {
  names: string[];
  nameTokens: string[][];
  nameNorm: string[];
  terms: string[];
  postings: number[][];
  typeTokens: string[][];
  kindTokens: string[][];
  areaTokens: string[][];
  places: SearchFile['places'];
}

export interface Results {
  districts: string[];
  kinds: string[];
  locations: number[];
  places: SearchFile['places'];
}

let indexPromise: Promise<Index> | null = null;

export function loadIndex(data: Data): Promise<Index> {
  indexPromise ??= (async () => {
    const file = (await (await fetch(searchUrl)).json()) as SearchFile;
    // Postings are delta-encoded on disk.
    const postings = file.postings.map((d) => {
      const out = new Array<number>(d.length);
      let acc = 0;
      for (let j = 0; j < d.length; j++) out[j] = acc = j === 0 ? d[0]! : acc + d[j]!;
      return out;
    });
    const { meta } = data.pins;
    return {
      names: file.names,
      nameTokens: file.names.map((n) => tokens(n)),
      nameNorm: file.names.map((n) => normalise(n)),
      terms: file.terms,
      postings,
      typeTokens: meta.types.map((t) => tokens(t)),
      kindTokens: meta.kinds.map((k) => tokens(`${k} ${categoryByKey.get(k)?.name ?? ''}`)),
      areaTokens: meta.areas.map((a) => tokens(a)),
      places: file.places,
    };
  })();
  return indexPromise;
}

/** Edit distance, giving up (returning max + 1) once it can't be within `max`. */
export function within(a: string, b: string, max: number): boolean {
  if (Math.abs(a.length - b.length) > max) return false;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      best = Math.min(best, cur[j]!);
    }
    if (best > max) return false;
    prev = cur;
  }
  return prev[b.length]! <= max;
}

/** 1 = prefix match, 0.6 = one typo (words of 4+ letters), 0 = no match. */
function wordScore(q: string, words: string[]): number {
  let best = 0;
  for (const w of words) {
    if (w.startsWith(q)) return 1;
    if (q.length >= 4 && best < 0.6 && within(q, w.slice(0, q.length + 1), 1)) best = 0.6;
  }
  return best;
}

function termMatches(index: Index, q: string): Set<number> {
  const out = new Set<number>();
  // terms are sorted: binary search for the first term >= q, then walk the prefix range.
  let lo = 0;
  let hi = index.terms.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (index.terms[mid]! < q) lo = mid + 1;
    else hi = mid;
  }
  for (let t = lo; t < index.terms.length && index.terms[t]!.startsWith(q); t++) {
    for (const i of index.postings[t]!) out.add(i);
  }
  return out;
}

export function search(data: Data, index: Index, query: string, limit = 60): Results {
  const qs = tokens(query);
  const empty: Results = { districts: [], kinds: [], locations: [], places: [] };
  if (qs.length === 0) return empty;
  const { meta } = data.pins;
  const whole = normalise(query);

  const districts = meta.areas.filter((_, a) => qs.every((q) => wordScore(q, index.areaTokens[a]!) > 0));
  const kinds = meta.kinds.filter((_, k) => qs.every((q) => wordScore(q, index.kindTokens[k]!) > 0));

  const desc = qs.map((q) => termMatches(index, q));
  const scored: [number, number][] = [];
  for (let i = 0; i < meta.count; i++) {
    let total = 0;
    let ok = true;
    for (let j = 0; j < qs.length; j++) {
      const q = qs[j]!;
      const area = data.pins.area[i]!;
      const s = Math.max(
        3 * wordScore(q, index.nameTokens[i]!),
        2 * wordScore(q, index.typeTokens[data.pins.type[i]!]!),
        1.5 * wordScore(q, index.kindTokens[data.pins.kind[i]!]!),
        area === NO_AREA ? 0 : 1.2 * wordScore(q, index.areaTokens[area]!),
        desc[j]!.has(i) ? 1 : 0,
      );
      if (s === 0) {
        ok = false;
        break;
      }
      total += s;
    }
    if (!ok) continue;
    if (index.nameNorm[i]!.includes(whole)) total += 2;
    scored.push([i, total]);
  }
  scored.sort((a, b) => b[1] - a[1] || index.names[a[0]]!.length - index.names[b[0]]!.length);

  const places = index.places.filter((p) => qs.every((q) => wordScore(q, tokens(p.n)) > 0)).slice(0, 5);
  return { districts, kinds, locations: scored.slice(0, limit).map(([i]) => i), places };
}
