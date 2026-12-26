// Build a scenario's warehouse into a DuckDB, run the user's SQL, and grade a submission. Pure apart from the LabDb it
// is given: the browser passes DuckDB-Wasm (engine.ts), the tests pass DuckDB in Node.
import type { CauseId } from '../causes';
import { generate, rng, toTables, type Rng, type Warehouse } from './generate';
import { compare, type Rows } from './grade';

export interface LabDb {
  /** Makes `text` readable as file `name` (before the lockdown only). */
  register(name: string, text: string): Promise<void>;
  /** Runs SQL; every value comes back as text (null for NULL). */
  query(sql: string): Promise<Rows>;
}

export type Answer =
  | { type: 'value'; referenceSql: string; tolerance: number }
  | { type: 'resultSet'; referenceSql: string; tolerance: number };

export type Scenario = {
  id: string; title: string; level: 'junior' | 'mid' | 'senior';
  seed: number;
  plant(w: Warehouse, r: Rng): void; // introduces the problem into the generated data
  views: string[]; // SQL run after loading (the broken dashboard views)
  facts: Record<string, string>; // single-value queries whose results go into the brief
  brief(f: Record<string, string>): string;
  task: string;
  answer: Answer;
  followUp: { question: string; options: CauseId[]; answer: CauseId[] };
  hints: [string, string, string];
  explanation: string;
  realTool: CauseId;
};

export type Built = {
  facts: Record<string, string>;
  expected: Rows; // the reference query's result on the freshly planted data
  schema: { name: string; kind: 'table' | 'view'; rows: number; columns: [string, string][] }[];
};

const lit = (s: string) => `'${s.replaceAll("'", "''")}'`;
export const dropSemicolon = (sql: string) => sql.trim().replace(/;\s*$/, '');
/** Every column as text, so results compare the same way everywhere. The newline keeps a trailing -- comment inside. */
export const wrap = (sql: string) => `SELECT COLUMNS(*)::VARCHAR FROM (\n${dropSemicolon(sql)}\n) AS q`;

/** The data a scenario loads: the seed's warehouse with the scenario's problem planted. Pure. */
export function plantedTables(s: Scenario) {
  const w = generate(s.seed);
  s.plant(w, rng(s.seed + 1));
  return toTables(w);
}

/** Loads the planted warehouse into an empty database, creates the views, and computes the brief and the answer. */
export async function build(s: Scenario, db: LabDb, onStep: (what: string) => void = () => {}): Promise<Built> {
  onStep('Generating the data');
  const tables = plantedTables(s);
  for (const t of tables) {
    onStep(`Loading ${t.name}`);
    await db.register(`${t.name}.csv`, t.csv);
    const cols = t.columns.map(([n, ty]) => `${lit(n)}: ${lit(ty)}`).join(', ');
    await db.query(`CREATE TABLE ${t.name} AS SELECT * FROM read_csv(${lit(`${t.name}.csv`)}, header = false, columns = {${cols}})`);
  }
  for (const v of s.views) await db.query(v);
  onStep('Checking the answer');
  const facts: Record<string, string> = {};
  for (const [k, q] of Object.entries(s.facts)) facts[k] = (await db.query(wrap(q))).rows[0]?.[0] ?? '';
  const expected = await db.query(wrap(s.answer.referenceSql));
  return { facts, expected, schema: await schemaOf(db) };
}

/** Tables and views now in the database (the user may have created or dropped some). */
export async function schemaOf(db: LabDb): Promise<Built['schema']> {
  const cols = (await db.query(
    "SELECT table_name, column_name, data_type FROM information_schema.columns WHERE table_schema = 'main' AND table_name <> '__lab_result' ORDER BY table_name, ordinal_position",
  )).rows;
  const kinds = new Map((await db.query("SELECT table_name, table_type FROM information_schema.tables WHERE table_schema = 'main'")).rows.map((r) => [r[0], r[1]]));
  const out: Built['schema'] = [];
  for (const [table, column, type] of cols) {
    let t = out.find((x) => x.name === table);
    if (!t) out.push((t = { name: table!, kind: kinds.get(table) === 'VIEW' ? 'view' : 'table', rows: 0, columns: [] }));
    t.columns.push([column!, type!]);
  }
  for (const t of out) if (t.kind === 'table') t.rows = Number((await db.query(`SELECT COUNT(*)::VARCHAR FROM "${t.name.replaceAll('"', '""')}"`)).rows[0][0]);
  return out;
}

/** Whether DuckDB reads `sql` as exactly one SELECT (WITH … included). */
export async function isSelect(sql: string, db: LabDb): Promise<boolean> {
  const j = (await db.query(`SELECT json_serialize_sql(${lit(dropSemicolon(sql))})::VARCHAR`)).rows[0]?.[0];
  try { const t = JSON.parse(j ?? '{}'); return !t.error && t.statements?.length === 1; } catch { return false; }
}

export const MAX_SHOWN = 1000;
export type Run = { columns: string[]; rows: (string | null)[][]; total: number; changed: boolean };

/** Runs what the user typed. A single SELECT shows its first 1,000 rows and its row count; anything else (DROP, UPDATE,
 *  CREATE…) just runs, and `changed` says the schema may have changed. Errors throw with DuckDB's message. */
export async function runUser(sql: string, db: LabDb): Promise<Run> {
  if (await isSelect(sql, db)) {
    await db.query(`CREATE OR REPLACE TEMP TABLE __lab_result AS ${wrap(sql)}`);
    const total = Number((await db.query('SELECT COUNT(*)::VARCHAR FROM __lab_result')).rows[0][0]);
    const r = await db.query(`SELECT * FROM __lab_result LIMIT ${MAX_SHOWN}`);
    return { ...r, total, changed: false };
  }
  const r = await db.query(sql);
  return { ...r, total: r.rows.length, changed: true };
}

export type Verdict = { ok: true } | { ok: false; message: string };

/** Grades a submission against the reference result computed when the data was built. */
export async function submit(sql: string, s: Scenario, built: Built, db: LabDb): Promise<Verdict> {
  if (!sql.trim()) return { ok: false, message: 'Write a query first.' };
  if (!(await isSelect(sql, db))) return { ok: false, message: 'Submit one SELECT query (WITH … is fine).' };
  let mine: Rows;
  try { mine = await db.query(wrap(sql)); } catch (e) {
    if ((e as Error)?.name === 'Timeout') throw e; // the engine is gone: the caller rebuilds it
    return { ok: false, message: `Your query failed: ${String((e as Error).message ?? e).split('\n')[0]}` };
  }
  return compare(mine, built.expected, s.answer);
}

/** The follow-up: right only when exactly the answer's causes are picked. */
export const causesRight = (picked: CauseId[], s: Scenario) =>
  picked.length === s.followUp.answer.length && s.followUp.answer.every((c) => picked.includes(c));
