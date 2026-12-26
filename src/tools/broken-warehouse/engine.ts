// The lab's own DuckDB-Wasm instance, in its own worker (not the file tools' or the SQL Edge Case Generator's). The
// json extension is loaded from this site, the warehouse is loaded from in-memory CSV, then external access is switched
// off and the configuration locked: a query can't read files (not even the loaded CSVs), fetch URLs or undo that.
// A query past the time limit terminates the worker; the caller then rebuilds from the seed.
import * as duckdb from '@duckdb/duckdb-wasm';
import type { LabDb } from '../../practice/lab/lab';
import { LOCKDOWN } from '../sql-edge-cases/logic/sandbox';

export const TIME_LIMIT_MS = 10_000;
export class Timeout extends Error { override name = 'Timeout'; }

export type Lab = { db: LabDb; lockdown(): Promise<void>; close(): Promise<void> };

let current: duckdb.AsyncDuckDB | null = null;

/** Terminates any previous instance and starts an empty one. */
export async function open(base: string, onProgress: (fraction: number) => void = () => {}): Promise<Lab> {
  await current?.terminate().catch(() => {});
  const abs = (p: string) => new URL(`${base}duckdb/${p}`, location.href).href;
  const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), new Worker(abs('duckdb-browser-eh.worker.js')));
  current = db;
  await db.instantiate(abs('duckdb-eh.wasm'), null, (p) => p.bytesTotal > 0 && onProgress(p.bytesLoaded / p.bytesTotal));
  await db.open({ query: { castBigIntToDouble: true } });
  const conn = await db.connect();
  await conn.query(`SET custom_extension_repository = '${abs('extensions')}'`);
  await conn.query('LOAD json'); // json_serialize_sql: tells a single SELECT from anything else

  const close = async () => { if (current === db) current = null; await db.terminate().catch(() => {}); };
  return {
    db: {
      register: (name, text) => db.registerFileText(name, text),
      async query(sql) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const limit = new Promise<never>((_, fail) => { timer = setTimeout(() => fail(new Timeout()), TIME_LIMIT_MS); });
        try {
          const t = await Promise.race([conn.query(sql), limit]);
          const columns = t.schema.fields.map((f) => f.name);
          return { columns, rows: t.toArray().map((r) => columns.map((c) => { const v = r[c]; return v === null || v === undefined ? null : String(v); })) };
        } catch (e) {
          if (e instanceof Timeout) await close();
          throw e;
        } finally {
          clearTimeout(timer);
        }
      },
    },
    async lockdown() { for (const s of LOCKDOWN) await conn.query(s); },
    close,
  };
}
