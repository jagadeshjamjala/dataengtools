// DuckDB-Wasm, self-hosted under the site base path. Imported dynamically by the UI, so no other page loads it.
// Single-threaded "eh" bundle: GitHub Pages can't send the cross-origin isolation headers threads need.
import * as duckdb from '@duckdb/duckdb-wasm';
import type { Table } from './logic/types';
import { parseJson } from './logic/json';

type Engine = { db: duckdb.AsyncDuckDB; conn: duckdb.AsyncDuckDBConnection };
let engine: Promise<Engine> | null = null;
let seq = 0;

export function startEngine(base: string, onProgress: (fraction: number) => void): Promise<Engine> {
  engine ??= (async () => {
    const abs = (p: string) => new URL(`${base}duckdb/${p}`, location.href).href;
    const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), new Worker(abs('duckdb-browser-eh.worker.js')));
    await db.instantiate(abs('duckdb-eh.wasm'), null, (p) => p.bytesTotal > 0 && onProgress(p.bytesLoaded / p.bytesTotal));
    await db.open({ query: { castBigIntToDouble: true } });
    const conn = await db.connect();
    // Extensions come from our own site, never extensions.duckdb.org (the CSP would block it anyway).
    const repo = abs('extensions');
    await conn.query(`SET custom_extension_repository = '${repo}'`);
    await conn.query(`SET autoinstall_extension_repository = '${repo}'`);
    await conn.query('LOAD parquet'); // load now, so nothing is fetched after files are dropped
    return { db, conn };
  })();
  engine.catch(() => (engine = null));
  return engine;
}

/** Ask the service worker to keep the engine for offline use. Resolves when cached, or quietly if there's no worker. */
export async function keepOffline(base: string): Promise<void> {
  const reg = await navigator.serviceWorker?.getRegistration(base).catch(() => undefined);
  const sw = reg?.active;
  if (!sw) return;
  const abs = (p: string) => new URL(`${base}duckdb/${p}`, location.href).href;
  // Extension path must match the pinned DuckDB version (see scripts/copy-duckdb.mjs).
  const urls = ['duckdb-browser-eh.worker.js', 'duckdb-eh.wasm', 'extensions/v1.4.3/wasm_eh/parquet.duckdb_extension.wasm'].map(abs);
  await new Promise<void>((resolve) => {
    const ch = new MessageChannel();
    ch.port1.onmessage = () => resolve();
    sw.postMessage({ type: 'cache', urls }, [ch.port2]);
    setTimeout(resolve, 15000);
  });
}

const quote = (id: string) => `"${id.replace(/"/g, '""')}"`;

/** Reads a CSV, Parquet or JSON file into text columns. CSV is read as all VARCHAR so values like 00123 survive. */
export async function loadTable(base: string, src: File | { name: string; text: string }): Promise<Table> {
  // JSON is parsed in plain TypeScript, which keeps numbers as written (10.50 stays 10.50).
  if (/\.(json|ndjson|jsonl)$/i.test(src.name)) return parseJson(src instanceof File ? await src.text() : src.text, src.name);
  const { db, conn } = await startEngine(base, () => {});
  const parquet = /\.parquet$/i.test(src.name);
  const internal = `f${++seq}.${parquet ? 'parquet' : 'csv'}`; // never put user file names in SQL
  if (src instanceof File) await db.registerFileHandle(internal, src, duckdb.DuckDBDataProtocol.BROWSER_FILEREADER, true);
  else await db.registerFileText(internal, src.text);
  try {
    let sql: string;
    if (parquet) {
      const desc = await conn.query(`DESCRIBE SELECT * FROM read_parquet('${internal}')`);
      const names = Array.from(desc.getChild('column_name')!, (v) => String(v));
      sql = `SELECT ${names.map((n) => `CAST(${quote(n)} AS VARCHAR) AS ${quote(n)}`).join(', ')} FROM read_parquet('${internal}')`;
    } else {
      sql = `SELECT * FROM read_csv('${internal}', all_varchar = true, header = true, allow_quoted_nulls = false)`;
    }
    const res = await conn.query(sql);
    const columns = res.schema.fields.map((f) => f.name);
    const data = columns.map((_, i) => Array.from(res.getChildAt(i)!, (v) => (v === null || v === undefined ? null : String(v))));
    return { name: src.name, columns, data, rows: res.numRows };
  } finally {
    await db.dropFile(internal).catch(() => {});
  }
}
