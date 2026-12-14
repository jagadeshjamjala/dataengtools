// Parse → model → seeded data → run the query on the base data and on each edge case. Pure apart from the Db it is
// given: the browser passes the isolated DuckDB-Wasm sandbox, the tests pass DuckDB in Node.
import { parseDdl } from '../../schema-drift/logic/ddl';
import type { Field } from '../../schema-drift/logic/model';
import { clone, generate, setupSql, teardownSql, type Dataset } from './data';
import { detect, type Risk } from './detect';
import { tokenize } from '../../migration-landmines/logic/tokenize';
import { wrap } from './sandbox';
import { build, tableKey, type Col, type ColType, type TableInfo } from './model';

export type Result = { columns: string[]; rows: (string | null)[][] } | { error: string };
export interface Db {
  /** json_serialize_sql(sql) as text. */
  parse(sql: string): Promise<string>;
  /** Runs setup, then the query, then teardown (always). */
  run(setup: string[], query: string, teardown: string[]): Promise<Result>;
}

export type Case = { risk: Risk; change?: string; data?: Dataset; result?: Result; changed?: boolean };
export type Investigation =
  | { error: string }
  | { query: string; data: Dataset; base: Result; cases: Case[]; unsupported: string[]; guessed: string[]; columnsFrom: Map<string, Col['typeFrom']> };

export const MAX_SQL = 50_000;

// "SELECT 1; -- done": cut the final ';' (and anything after it that is only comments), so the wrapper sees one query.
export function dropFinalSemicolon(sql: string): string {
  const toks = tokenize(sql);
  if (toks[toks.length - 1]?.v !== ';') return sql;
  for (let i = sql.lastIndexOf(';'); i >= 0; i = sql.lastIndexOf(';', i - 1)) {
    if (tokenize(sql.slice(i + 1)).length === 0 && tokenize(sql.slice(0, i)).length === toks.length - 1) return sql.slice(0, i).trim();
  }
  return sql;
}

const FAMILY: Record<string, ColType> = { integer: 'INTEGER', decimal: 'DECIMAL(12,2)', float: 'DOUBLE', string: 'VARCHAR', boolean: 'BOOLEAN', date: 'DATE', timestamp: 'TIMESTAMP', time: 'TIME' };
const ddlType = (f: Field): ColType => (f.family === 'integer' && (f.bits ?? 32) > 32 ? 'BIGINT' : f.family === 'timestamp' && f.tz ? 'TIMESTAMPTZ' : FAMILY[f.family] ?? 'VARCHAR');

/** CREATE TABLE statements (any number) → tables with typed columns. */
export function readDdl(text: string): { tables: Map<string, TableInfo>; error?: string } {
  const tables = new Map<string, TableInfo>();
  const starts = [...text.matchAll(/\bCREATE\s+(?:\w+\s+){0,4}TABLE\b/gi)].map((m) => m.index!);
  try {
    starts.forEach((s, i) => {
      const schema = parseDdl(text.slice(s, starts[i + 1] ?? text.length), 'postgres');
      const parts = schema.name.split('.');
      const name = parts.pop()!, sch = parts.pop() ?? '';
      const key = tableKey(sch, name);
      tables.set(key, { key, schema: sch, name, columns: new Map(schema.fields.map((f) => [f.name.toLowerCase(), { name: f.name, type: ddlType(f), typeFrom: 'ddl' as const }])) });
    });
  } catch (e) {
    return { tables, error: `Couldn't read the table definitions: ${(e as Error).message}.` };
  }
  return { tables };
}

/** Same rows, any order (ORDER BY is compared only where it is the risk). */
export const sameRows = (a: Result, b: Result) =>
  'error' in a || 'error' in b ? 'error' in a && 'error' in b && a.error === b.error : JSON.stringify(a.rows.map((r) => JSON.stringify(r)).sort()) === JSON.stringify(b.rows.map((r) => JSON.stringify(r)).sort()) && a.columns.join() === b.columns.join();

export async function investigate(sqlIn: string, ddlText: string, seed: number, today: string, db: Db): Promise<Investigation> {
  const query = dropFinalSemicolon(sqlIn.trim());
  if (!query) return { error: 'Paste a SELECT query.' };
  if (query.length > MAX_SQL) return { error: `The query is over ${MAX_SQL.toLocaleString('en-US')} characters.` };
  let tree;
  try {
    tree = JSON.parse(await db.parse(query));
  } catch (e) {
    return { error: `Couldn't parse the query: ${(e as Error).message}` };
  }
  if (tree.error) return { error: /Only SELECT/.test(tree.error_message) ? 'Only SELECT queries (with WITH / CTEs) are supported: the query is never allowed to change data.' : `DuckDB couldn't parse it: ${tree.error_message}` };
  if (tree.statements?.length !== 1) return { error: 'Paste one SELECT statement at a time.' };
  // The text that actually runs is the wrapped query: it must also be exactly one SELECT.
  const wrapped = JSON.parse(await db.parse(wrap(query)).catch(() => '{"error":true}'));
  if (wrapped.error || wrapped.statements?.length !== 1) return { error: "This query can't be run safely as a single SELECT." };
  const ddl = ddlText.trim() ? readDdl(ddlText) : { tables: new Map<string, TableInfo>() };
  if (ddl.error) return { error: ddl.error };
  const m = build(tree.statements[0], ddl.tables);
  const today10 = today.slice(0, 10);
  const data = generate(m, seed, today10);
  const run = (d: Dataset) => db.run(setupSql(d), query, teardownSql(d));
  const base = await run(data);
  const cases: Case[] = [];
  for (const risk of detect(m, query, today10)) {
    if (!risk.edit) { cases.push({ risk }); continue; }
    const d = clone(data);
    const change = risk.edit(d);
    const result = await run(d);
    cases.push({ risk, change, data: d, result, changed: !sameRows(base, result) });
  }
  const guessed: string[] = [];
  const columnsFrom = new Map<string, Col['typeFrom']>();
  for (const t of m.tables.values()) for (const c of t.columns.values()) {
    columnsFrom.set(`${t.key}.${c.name.toLowerCase()}`, c.typeFrom);
    if (c.typeFrom !== 'ddl') guessed.push(`${t.name}.${c.name} ${c.type}`);
  }
  return { query, data, base, cases, unsupported: [...new Set(m.unsupported)], guessed, columnsFrom };
}
