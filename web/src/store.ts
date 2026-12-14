/**
 * Found state and notes. Phase 2 keeps them in localStorage on this device; phase 4 swaps the backing for the
 * Worker API (D1) so they sync between phone, PC and Claude. Keyed by location id.
 */

const FOUND_KEY = 'leonida.found';
const NOTES_KEY = 'leonida.notes';

type Listener = () => void;

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

class Store {
  private found = new Set<string>(read<string[]>(FOUND_KEY, []));
  private notes = new Map<string, string>(Object.entries(read<Record<string, string>>(NOTES_KEY, {})));
  private listeners = new Set<Listener>();

  isFound(id: string): boolean {
    return this.found.has(id);
  }

  foundIds(): ReadonlySet<string> {
    return this.found;
  }

  setFound(ids: string[], found: boolean): void {
    for (const id of ids) {
      if (found) this.found.add(id);
      else this.found.delete(id);
    }
    localStorage.setItem(FOUND_KEY, JSON.stringify([...this.found]));
    this.emit();
  }

  note(id: string): string {
    return this.notes.get(id) ?? '';
  }

  setNote(id: string, text: string): void {
    if (text.trim()) this.notes.set(id, text);
    else this.notes.delete(id);
    localStorage.setItem(NOTES_KEY, JSON.stringify(Object.fromEntries(this.notes)));
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit() {
    for (const fn of this.listeners) fn();
  }
}

export const store = new Store();
