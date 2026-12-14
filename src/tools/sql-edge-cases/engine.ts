// The sandbox: its own DuckDB-Wasm instance (not the file tools' one), in its own worker. json and icu are loaded from
// this site, then external access is switched off and the configuration locked, so a query can't read files, fetch
// URLs, load extensions or undo the lockdown. A query that runs too long terminates the worker; the next run starts
// a fresh instance.
import * as duckdb from '@duckdb/duckdb-wasm';
import type { Db, Result } from './logic/investigate';
import { LOCKDOWN, wrap } from './logic/sandbox';

type Engine = { db: duckdb.AsyncDuckDB; conn: duckdb.AsyncDuckDBConnection };
let engine: Promise<Engine> | null = null;
export const TIME_LIMIT_MS = 5000;

export function start(base: string, onProgress: (fraction: number) => void = () => {}): Promise<Engine> {
  engine ??= (async () => {
    const abs = (p: string) => new URL(`${base}duckdb/${p}`, location.href).href;
    const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), new Worker(abs('duckdb-browser-eh.worker.js')));
    await db.instantiate(abs('duckdb-eh.wasm'), null, (p) => p.bytesTotal > 0 && onProgress(p.bytesLoaded / p.bytesTotal));
    await db.open({ query: { castBigIntToDouble: true } });
    const conn = await db.connect();
    await conn.query(`SET custom_extension_repository = '${abs('extensions')}'`);
    await conn.query('LOAD json');
    await conn.query('LOAD icu');
    for (const s of LOCKDOWN) await conn.query(s);
    return { db, conn };
  })();
  engine.catch(() => (engine = null));
  return engine;
}

async function stop() {
  const e = engine;
  engine = null;
  if (e) await e.then((x) => x.db.terminate()).catch(() => {});
}

const message = (e: unknown) => String((e as Error)?.message ?? e).split('\n')[0];

export function browserDb(base: string): Db {
  return {
    async parse(sql) {
      const { conn } = await start(base);
      const st = await conn.prepare('SELECT json_serialize_sql(?::VARCHAR)::VARCHAR AS j');
      try { return String((await st.query(sql)).toArray()[0].toJSON().j); } finally { await st.close(); }
    },
    async run(setup, queries, teardown): Promise<Result[]> {
      const { conn } = await start(base);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const limit = new Promise<never>((_, fail) => { timer = setTimeout(() => fail(new Error('timeout')), TIME_LIMIT_MS); });
      limit.catch(() => {}); // handled where raced; avoids an unhandled rejection during setup
      const one = async (q: string): Promise<Result> => {
        try {
          const t = await Promise.race([conn.query(wrap(q)), limit]);
          const columns = t.schema.fields.map((f) => f.name);
          return { columns, rows: t.toArray().map((r) => columns.map((c) => { const v = r[c]; return v === null || v === undefined ? null : String(v); })) };
        } catch (e) {
          if (message(e) === 'timeout') throw e;
          return { error: message(e) };
        }
      };
      try {
        for (const s of setup) await conn.query(s);
        const out: Result[] = [];
        for (const q of queries) out.push(await one(q));
        return out;
      } catch (e) {
        if (message(e) === 'timeout') { await stop(); return queries.map(() => ({ error: `Stopped after ${TIME_LIMIT_MS / 1000} seconds.` })); }
        return queries.map(() => ({ error: message(e) }));
      } finally {
        clearTimeout(timer);
        if (engine) for (const s of teardown) await conn.query(s).catch(() => {});
      }
    },
  };
}

export const cancel = stop;
