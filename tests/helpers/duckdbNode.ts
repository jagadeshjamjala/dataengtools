// The same DuckDB-Wasm build the site ships, run in Node for tests (blocking API, no worker). Sandboxed like the
// browser engine: external access off and the configuration locked.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { Db, Result } from '../../src/tools/sql-edge-cases/logic/investigate';
import { LOCKDOWN, wrap } from '../../src/tools/sql-edge-cases/logic/sandbox';
import type { LabDb } from '../../src/practice/lab/lab';

const require = createRequire(import.meta.url);
/* eslint-disable @typescript-eslint/no-explicit-any */
let conn: any = null;
const SERVER = `const http = require('http'), fs = require('fs'), path = require('path'); const root = process.argv[1];
const s = http.createServer((q, r) => { const f = path.join(root, path.normalize(decodeURIComponent(q.url.split('?')[0]))); if (!f.startsWith(root)) { r.writeHead(403); return r.end(); }
fs.readFile(f, (e, b) => { if (e) { r.writeHead(404); r.end(); } else { r.writeHead(200); r.end(b); } }); });
s.listen(0, '127.0.0.1', () => console.log(s.address().port));`;

async function instance() {
  const dist = dirname(require.resolve('@duckdb/duckdb-wasm/dist/duckdb-node-blocking.cjs'));
  const duckdb = require(join(dist, 'duckdb-node-blocking.cjs'));
  const db = await duckdb.createDuckDB(
    { mvp: { mainModule: join(dist, 'duckdb-mvp.wasm'), mainWorker: '' }, eh: { mainModule: join(dist, 'duckdb-eh.wasm'), mainWorker: '' } },
    new duckdb.VoidLogger(), duckdb.NODE_RUNTIME,
  );
  await db.instantiate();
  return db;
}

async function connect() {
  if (conn) return conn;
  conn = (await instance()).connect();
  await loadExtensions(conn);
  for (const s of LOCKDOWN) conn.query(s);
  return conn;
}

async function loadExtensions(c: any) {
  // DuckDB-Wasm loads extensions over HTTP with a blocking request, so the vendored files are served from a child
  // process (a server in this process could not answer while it waits). Loaded once, before the lockdown.
  const server = spawn(process.execPath, ['-e', SERVER, join(process.cwd(), 'vendor/duckdb-extensions')]);
  const port = await new Promise<string>((ok, fail) => { server.stdout.once('data', (b) => ok(String(b).trim())); server.once('error', fail); });
  try {
    c.query(`SET custom_extension_repository = 'http://127.0.0.1:${port}'`);
    c.query('LOAD json');
    c.query('LOAD icu');
  } finally {
    server.kill();
  }
}

const rows = (t: any): Result => {
  const columns: string[] = t.schema.fields.map((f: any) => f.name);
  return { columns, rows: t.toArray().map((r: any) => columns.map((c) => { const v = r[c]; return v === null || v === undefined ? null : String(v); })) };
};

export const nodeDb: Db = {
  async parse(sql) {
    const c = await connect();
    const s = c.prepare('SELECT json_serialize_sql(?::VARCHAR)::VARCHAR AS j');
    try { return s.query(sql).toArray()[0].toJSON().j; } finally { s.close(); }
  },
  async run(setup, queries, teardown) {
    const c = await connect();
    const fail = (e: unknown): Result => ({ error: String((e as Error).message ?? e).split('\n')[0] });
    try {
      for (const st of setup) c.query(st);
      return queries.map((q) => { try { return rows(c.query(wrap(q))); } catch (e) { return fail(e); } });
    } catch (e) {
      return queries.map(() => fail(e));
    } finally {
      for (const st of teardown) { try { c.query(st); } catch { /* already gone */ } }
    }
  },
};

export async function sql(q: string) { return rows((await connect()).query(q)); }

/** A fresh, separate instance for Broken Warehouse Lab, as the browser builds it: files can be registered and read until
 *  lockdown() is called. Every value comes back as text. */
export async function labDb(): Promise<LabDb & { lockdown(): void }> {
  const db = await instance();
  const c = db.connect();
  await loadExtensions(c);
  return {
    async register(name, text) { db.registerFileText(name, text); },
    async query(q) {
      const t = c.query(q);
      const columns: string[] = t.schema.fields.map((f: any) => f.name);
      return { columns, rows: t.toArray().map((r: any) => columns.map((k) => { const v = r[k]; return v === null || v === undefined ? null : String(v); })) };
    },
    lockdown() { for (const s of LOCKDOWN) c.query(s); },
  };
}
