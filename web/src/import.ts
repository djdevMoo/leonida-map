/**
 * Progress import: paste or upload a list of location names or ids (one per line, or a CSV whose first column is the
 * name), see what matched, then mark them all found in one go. Names match exactly after tidying case, accents and
 * punctuation; a name shared by several locations is listed, not guessed.
 */
import type { Data } from './data.ts';
import { h } from './dom.ts';
import { loadIndex } from './search.ts';

export interface ImportResult {
  matched: number[];
  ambiguous: { line: string; count: number }[];
  unmatched: string[];
  already: number;
}

export function tidy(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Lines from pasted text or a file. CSV-ish lines use their first field; a header row like "name" is skipped. */
/** A line that is only location ids, comma-separated (ids always contain a hyphen: `safehouse-003`). */
const ID_LIST = /^[a-z0-9]+(-[a-z0-9]+)+(\s*,\s*[a-z0-9]+(-[a-z0-9]+)+)+$/i;

export function linesOf(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    let line = raw.trim();
    if (!line) continue;
    if (/[\t,;]/.test(line) && !ID_LIST.test(line)) {
      const first = /^"((?:[^"]|"")*)"|^([^\t,;]*)/.exec(line)!;
      line = (first[1]?.replace(/""/g, '"') ?? first[2] ?? '').trim();
    }
    // A plain comma-separated list of ids on one line.
    if (ID_LIST.test(line)) out.push(...line.split(',').map((x) => x.trim()));
    else if (line && !/^(name|id|location|title)$/i.test(line)) out.push(line);
  }
  return out;
}

export function matchLines(
  lines: string[],
  data: Data,
  names: readonly string[],
  isFound: (id: string) => boolean,
): ImportResult {
  const byName = new Map<string, number[]>();
  names.forEach((n, i) => {
    const k = tidy(n);
    byName.set(k, [...(byName.get(k) ?? []), i]);
  });
  const matched = new Set<number>();
  const ambiguous: ImportResult['ambiguous'] = [];
  const unmatched: string[] = [];
  for (const line of lines) {
    const byId = data.index.get(line.trim());
    if (byId !== undefined) {
      matched.add(byId);
      continue;
    }
    const hits = byName.get(tidy(line)) ?? [];
    if (hits.length === 1) matched.add(hits[0]!);
    else if (hits.length > 1) ambiguous.push({ line, count: hits.length });
    else unmatched.push(line);
  }
  const list = [...matched];
  return {
    matched: list,
    ambiguous,
    unmatched,
    already: list.filter((i) => isFound(data.pins.ids[i]!)).length,
  };
}

export interface ImportProps {
  data: Data;
  isFound: (id: string) => boolean;
  onImport(indexes: number[]): void;
  onClose(): void;
}

export function renderImport(p: ImportProps): HTMLElement {
  const text = h('textarea', {
    class: 'import-text',
    rows: 8,
    placeholder: 'Jack of Hearts card: Jada Watts (Gold)\nStarlet Motel Construction Stunt Jump\ncollectible-card-029',
    'aria-label': 'Names or ids, one per line',
  });
  const file = h('input', {
    type: 'file',
    accept: '.txt,.csv,.tsv,text/plain,text/csv',
    'aria-label': 'Upload a file',
  });
  const out = h('div', { class: 'import-out', 'aria-live': 'polite' });
  let result: ImportResult | null = null;

  const check = async () => {
    const lines = linesOf(text.value);
    if (!lines.length) {
      out.replaceChildren(h('p', { class: 'muted' }, 'Paste some names or ids first.'));
      return;
    }
    out.replaceChildren(h('p', { class: 'muted' }, 'Matching…'));
    const index = await loadIndex(p.data);
    result = matchLines(lines, p.data, index.names, p.isFound);
    const r = result;
    const fresh = r.matched.length - r.already;
    out.replaceChildren(
      h(
        'div',
        null,
        h(
          'p',
          { class: 'import-summary' },
          h('strong', null, `${r.matched.length} matched`),
          r.already ? ` (${r.already} already found)` : '',
          r.ambiguous.length ? ` · ${r.ambiguous.length} shared names` : '',
          r.unmatched.length ? ` · ${r.unmatched.length} not recognised` : '',
        ),
        r.ambiguous.length > 0 &&
          h(
            'details',
            null,
            h('summary', null, 'Shared names (skipped: use the id instead)'),
            h(
              'ul',
              { class: 'import-list' },
              ...r.ambiguous.map((a) => h('li', null, `${a.line} · ${a.count} places`)),
            ),
          ),
        r.unmatched.length > 0 &&
          h(
            'details',
            null,
            h('summary', null, 'Not recognised'),
            h('ul', { class: 'import-list' }, ...r.unmatched.slice(0, 200).map((u) => h('li', null, u))),
          ),
        h(
          'button',
          {
            type: 'button',
            class: 'found-btn',
            disabled: fresh === 0,
            onclick: () => p.onImport(r.matched),
          },
          fresh ? `Mark ${fresh} found` : 'Nothing new to mark',
        ),
      ),
    );
  };

  file.addEventListener('change', async () => {
    const f = file.files?.[0];
    if (!f) return;
    if (f.size > 2_000_000) {
      out.replaceChildren(h('p', { class: 'error' }, 'That file is over 2 MB.'));
      return;
    }
    text.value = await f.text();
    void check();
  });

  return h(
    'section',
    { class: 'import' },
    h(
      'header',
      { class: 'route-head' },
      h('h2', null, 'Import progress'),
      h('button', { type: 'button', class: 'link-btn', onclick: () => p.onClose() }, '← Filters'),
    ),
    h(
      'p',
      { class: 'muted small' },
      'Paste names or ids, one per line, or upload a .txt or .csv (first column). Nothing changes until you confirm.',
    ),
    text,
    h(
      'div',
      { class: 'row' },
      h('button', { type: 'button', class: 'chip', onclick: () => void check() }, 'Check list'),
      h('label', { class: 'chip file-chip' }, 'Upload file', file),
    ),
    out,
  );
}
