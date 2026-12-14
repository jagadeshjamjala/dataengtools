// Parse → model → seeded data → run the query on the base data and on each edge case. Pure apart from the Db it is
// given: the browser passes the isolated DuckDB-Wasm sandbox, the tests pass DuckDB in Node.
import { parseDdl } from '../../schema-drift/logic/ddl';
import type { Field } from '../../schema-drift/logic/model';
import { broken, checkSql, describe, equivalenceSql, type Assertion } from './assert';
import { clone, generate, setupSql, teardownSql, type Dataset } from './data';
import { detect, type Risk } from './detect';
import { tokenize } from '../../migration-landmines/logic/tokenize';
import { wrap } from './sandbox';
import { build, tableKey, type Col, type ColType, type TableInfo } from './model';

export type Result = { columns: string[]; rows: (string | null)[][] } | { error: string };
export interface Db {
  /** json_serialize_sql(sql) as text. */
  parse(sql: string): Promise<string>;
  /** Runs setup, then each query (wrapped; one result or error each), then teardown (always). */
  run(setup: string[], queries: string[], teardown: string[]): Promise<Result[]>;
}

/** One assertion (or the reference query) on one dataset: failing rows mean it is broken. */
export type Verdict = { id: number | 'reference'; label: string; error?: string; failing?: Result };
export type Options = {
  assertions?: Assertion[];
  reference?: string; // a SELECT known to be right: same data, compared as a multiset
  ordered?: boolean; // also compare row order with the reference
  data?: Dataset; // the user's edited tables, used in place of generated ones with the same columns
  files?: Dataset; // tables from the user's files: they replace generated tables of the same name
};
export type Case = { risk: Risk; change?: string; data?: Dataset; result?: Result; changed?: boolean; verdicts?: Verdict[] };
export type Investigation =
  | { error: string }
  | {
      query: string; data: Dataset; base: Result; baseVerdicts: Verdict[]; reference?: string; ordered?: boolean; cases: Case[];
      unsupported: string[]; guessed: string[]; columnsFrom: Map<string, Col['typeFrom']>;
      checks: { a: Assertion; label: string; error?: string }[];
    };

export { broken };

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

async function oneSelect(db: Db, sql: string): Promise<string | null> {
  try {
    const t = JSON.parse(await db.parse(sql));
    if (t.error) return /Only SELECT/.test(t.error_message) ? 'Only SELECT queries (with WITH / CTEs) are supported: the query is never allowed to change data.' : `DuckDB couldn't parse it: ${t.error_message}`;
    if (t.statements?.length !== 1) return 'Paste one SELECT statement at a time.';
  } catch (e) {
    return `Couldn't parse the query: ${(e as Error).message}`;
  }
  // The text that actually runs is wrapped: it must also be exactly one SELECT.
  const w = JSON.parse(await db.parse(wrap(sql)).catch(() => '{"error":true}'));
  return w.error || w.statements?.length !== 1 ? "This query can't be run safely as a single SELECT." : null;
}

/** Generated tables, replaced by the user's edited ones where the columns still match. */
function merge(generated: Dataset, edited?: Dataset): Dataset {
  if (!edited) return generated;
  const sig = (t: Dataset extends Map<string, infer T> ? T : never) => t.columns.map((c) => `${c.name} ${c.type}`).join();
  return new Map([...generated].map(([k, t]) => { const e = edited.get(k); return [k, e && sig(e) === sig(t) ? e : t]; }));
}

type Plan = { query: string; checks: { a: Assertion; sql: string }[]; reference?: string; ordered?: boolean };

/** Runs the query, every assertion and the reference on one dataset. */
async function evaluate(db: Db, p: Plan, d: Dataset): Promise<{ result: Result; verdicts: Verdict[] }> {
  const qs = [p.query, ...p.checks.map((c) => c.sql), ...(p.reference ? [p.reference, equivalenceSql(p.query, p.reference)] : [])];
  const out = await db.run(setupSql(d), qs, teardownSql(d));
  const verdicts: Verdict[] = p.checks.map((c, i) => {
    const r = out[1 + i];
    return 'error' in r ? { id: c.a.id, label: describe(c.a), error: r.error } : { id: c.a.id, label: describe(c.a), failing: r };
  });
  if (p.reference) {
    const ref = out[out.length - 2], diff = out[out.length - 1], mine = out[0];
    let failing: Result | undefined = 'error' in diff ? undefined : diff;
    // Same rows as a multiset, but a different order where order was asked for: show both orders.
    if (failing && !failing.rows.length && p.ordered && !('error' in mine) && !('error' in ref) && JSON.stringify(mine.rows) !== JSON.stringify(ref.rows)) {
      failing = { columns: ['side', ...mine.columns], rows: [...mine.rows.map((r) => ['your order', ...r]), ...ref.rows.map((r) => ['reference order', ...r])] };
    }
    verdicts.push({ id: 'reference', label: p.ordered ? 'same rows, in the same order, as the reference query' : 'same rows as the reference query', ...('error' in diff ? { error: diff.error } : { failing }) });
  }
  return { result: out[0], verdicts };
}

export async function investigate(sqlIn: string, ddlText: string, seed: number, today: string, db: Db, opts: Options = {}): Promise<Investigation> {
  const query = dropFinalSemicolon(sqlIn.trim());
  if (!query) return { error: 'Paste a SELECT query.' };
  if (query.length > MAX_SQL) return { error: `The query is over ${MAX_SQL.toLocaleString('en-US')} characters.` };
  const bad = await oneSelect(db, query);
  if (bad) return { error: bad };
  const tree = JSON.parse(await db.parse(query));
  const reference = opts.reference?.trim() ? dropFinalSemicolon(opts.reference.trim()) : undefined;
  if (reference) {
    if (reference.length > MAX_SQL) return { error: `The reference query is over ${MAX_SQL.toLocaleString('en-US')} characters.` };
    const r = await oneSelect(db, reference);
    if (r) return { error: `Reference query: ${r}` };
  }
  const ddl = ddlText.trim() ? readDdl(ddlText) : { tables: new Map<string, TableInfo>() };
  if (ddl.error) return { error: ddl.error };
  const m = build(tree.statements[0], ddl.tables);
  const today10 = today.slice(0, 10);
  const generated = generate(m, seed, today10);
  for (const [k, t] of opts.files ?? []) generated.set(k, t); // files first, so edits to them still apply
  const data = merge(generated, opts.data);

  // Every assertion is composed with the query and must itself parse as one SELECT, or it is not run.
  const checks: { a: Assertion; label: string; error?: string }[] = [];
  const plan: Plan = { query, checks: [], reference, ordered: opts.ordered };
  for (const a of opts.assertions ?? []) {
    const table = a.kind === 'relationship' ? a.table : a.kind === 'aggregate' && a.value === undefined ? a.table : undefined;
    if (table !== undefined && !data.has(table)) { checks.push({ a, label: describe(a), error: 'Pick a table the query reads.' }); continue; }
    const sql = checkSql(a, query, data);
    const err = a.kind === 'custom' && a.sql.length > MAX_SQL ? 'Too long.' : await oneSelect(db, sql);
    checks.push({ a, label: describe(a, (k) => data.get(k)?.name ?? k), error: err ?? undefined });
    if (!err) plan.checks.push({ a, sql });
  }

  const base = await evaluate(db, plan, data);
  const cases: Case[] = [];
  for (const risk of detect(m, query, today10)) {
    if (!risk.edit) { cases.push({ risk }); continue; }
    const d = clone(data);
    let change: string;
    try {
      change = risk.edit(d);
    } catch {
      cases.push({ risk, change: "This edge case needs rows the tables don't have (restore the generated data or add rows)." });
      continue;
    }
    const r = await evaluate(db, plan, d);
    cases.push({ risk, change, data: d, result: r.result, changed: !sameRows(base.result, r.result), verdicts: r.verdicts });
  }
  const guessed: string[] = [];
  const columnsFrom = new Map<string, Col['typeFrom']>();
  for (const t of m.tables.values()) for (const c of t.columns.values()) {
    columnsFrom.set(`${t.key}.${c.name.toLowerCase()}`, c.typeFrom);
    if (c.typeFrom !== 'ddl') guessed.push(`${t.name}.${c.name} ${c.type}`);
  }
  return { query, data, base: base.result, baseVerdicts: base.verdicts, reference, ordered: opts.ordered, cases, checks, unsupported: [...new Set(m.unsupported)], guessed, columnsFrom };
}

export const MAX_SHRINK_RUNS = 200;

/**
 * Smallest data that still shows the failure. With an edge case: the smallest base tables that pass every assertion
 * while the same edge case applied to them breaks the same ones (so the edge case stays the cause; rows are only
 * removed). Without one (edited tables that already fail): the smallest tables that still break them.
 */
export async function shrink(x: Exclude<Investigation, { error: string }>, c: Case | null, db: Db): Promise<{ data: Dataset; removed: number; runs: number; verdicts: Verdict[] }> {
  const plan: Plan = { query: x.query, checks: x.checks.filter((k) => !k.error).map((k) => ({ a: k.a, sql: checkSql(k.a, x.query, x.data) })), reference: x.reference, ordered: x.ordered };
  const edit = c?.risk.edit;
  const target = (edit ? c!.verdicts ?? [] : x.baseVerdicts).filter((v) => broken([v])).map((v) => v.id);
  let runs = 0;
  // The data shown for a candidate base: the edge case applied to it (or the base itself), and whether it still fails.
  const test = async (base: Dataset): Promise<{ ok: boolean; shown: Dataset; verdicts: Verdict[] }> => {
    let shown = base;
    if (edit) {
      runs++;
      if (broken((await evaluate(db, plan, base)).verdicts)) return { ok: false, shown, verdicts: [] };
      shown = clone(base);
      try { edit(shown); } catch { return { ok: false, shown, verdicts: [] }; }
    }
    runs++;
    const r = await evaluate(db, plan, shown);
    return { ok: target.every((id) => broken(r.verdicts.filter((v) => v.id === id))), shown, verdicts: r.verdicts };
  };
  let cur = clone(x.data);
  let best = await test(cur);
  if (!target.length || !best.ok) return { data: c?.data ?? x.data, removed: 0, runs, verdicts: c?.verdicts ?? x.baseVerdicts };
  let removed = 0, progress = true;
  while (progress && runs < MAX_SHRINK_RUNS) {
    progress = false;
    for (const t of cur.values()) {
      for (let i = t.rows.length - 1; i >= 0 && runs < MAX_SHRINK_RUNS; i--) {
        const d = clone(cur);
        d.get(t.key)!.rows.splice(i, 1);
        const r = await test(d);
        if (r.ok) { cur = d; best = r; removed++; progress = true; break; }
      }
      if (progress) break;
    }
  }
  return { data: best.shown, removed, runs, verdicts: best.verdicts };
}
