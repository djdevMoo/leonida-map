/** The search box's index: loads search.json on first use (shared/search.ts does the matching). */
import { buildIndex, search as searchPins, type Index, type Results, type SearchFile } from '../../shared/search.ts';
import searchUrl from './generated/search.json?url';
import { categoryByKey, type Data } from './data.ts';

export type { Index, Results };

let indexPromise: Promise<Index> | null = null;

export function loadIndex(data: Data): Promise<Index> {
  indexPromise ??= (async () => {
    const file = (await (await fetch(searchUrl)).json()) as SearchFile;
    return buildIndex(file, data.pins, (k) => categoryByKey.get(k)?.name ?? '');
  })();
  return indexPromise;
}

export function search(data: Data, index: Index, query: string, limit = 60): Results {
  return searchPins(data.pins, index, query, limit);
}
