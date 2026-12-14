/**
 * A stand-in for D1 over Node's built-in SQLite, so the API's real SQL runs in tests. D1 is SQLite too; this covers
 * only what the Worker uses: prepare/bind/first/all/run and batch (one transaction).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

class Stmt {
  params: unknown[] = [];
  readonly db: DatabaseSync;
  readonly sql: string;
  constructor(db: DatabaseSync, sql: string) {
    this.db = db;
    this.sql = sql;
  }
  bind(...params: unknown[]) {
    const s = new Stmt(this.db, this.sql);
    s.params = params;
    return s;
  }
  private exec() {
    // D1 numbers ?1 style and plain ? alike; node:sqlite handles both when given positional values.
    const st = this.db.prepare(this.sql);
    const rows = st.columns().length ? st.all(...this.params) : (st.run(...this.params), []);
    return { results: rows.map((r) => ({ ...r })), success: true, meta: {} };
  }
  async all() {
    return this.exec();
  }
  async run() {
    return this.exec();
  }
  async first<T>() {
    return (this.exec().results[0] ?? null) as T | null;
  }
}

export function fakeD1(): D1Database {
  const db = new DatabaseSync(':memory:');
  const dir = new URL('../migrations/', import.meta.url);
  for (const f of readdirSync(dir).sort()) db.exec(readFileSync(new URL(f, dir), 'utf8'));
  return {
    prepare: (sql: string) => new Stmt(db, sql),
    batch: async (stmts: Stmt[]) => {
      db.exec('BEGIN');
      try {
        const out = [];
        for (const s of stmts) out.push(await s.all());
        db.exec('COMMIT');
        return out;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
  } as unknown as D1Database;
}
