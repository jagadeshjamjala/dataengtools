import type { CauseId } from '../../../practice/causes';

export type Puzzle = {
  id: number;
  title: string;
  level: 'junior' | 'mid' | 'senior';
  dialect: 'snowflake' | 'sqlserver' | 'postgres' | 'duckdb' | 'any';
  story: string;
  setupSql: string; // CREATE + INSERT … VALUES only, DuckDB-compatible (the page shows the tables parsed from it)
  query: string; // the buggy query, in the puzzle's dialect
  testQuery?: string; // test-only DuckDB variant when `query` isn't DuckDB-compatible (e.g. // for SQL Server's /)
  got: string; // what it returned: one row per line, cells joined by " | ", text in single quotes
  expected: string;
  options: CauseId[];
  answer: CauseId;
  hint: string;
  explanation: string;
  fixedQuery: string;
  testFixedQuery?: string;
  note?: string; // dialect note, shown with the answer
  seeAlso?: string; // another live tool id, shown with the answer
};

export const DIALECT_NAME: Record<Puzzle['dialect'], string> = {
  snowflake: 'Snowflake', sqlserver: 'SQL Server', postgres: 'PostgreSQL', duckdb: 'DuckDB', any: 'Any SQL',
};

const files = import.meta.glob<Puzzle>('../../../practice/puzzles/*.json', { eager: true, import: 'default' });
/** In launch order: puzzle #1 first. */
export const puzzles: Puzzle[] = Object.values(files).sort((a, b) => a.id - b.id);

export type Table = { name: string; columns: { name: string; type: string }[]; rows: (string | null)[][] };

/** Reads the tables out of a puzzle's setupSql (our own CREATE TABLE / INSERT … VALUES form only). */
export function tablesOf(setupSql: string): Table[] {
  const tables: Table[] = [];
  for (const stmt of statements(setupSql)) {
    const create = /^CREATE TABLE (\w+) \((.*)\)$/is.exec(stmt);
    if (create) {
      const columns = create[2].split(',').map((c) => { const [name, ...t] = c.trim().split(/\s+/); return { name, type: t.join(' ') }; });
      tables.push({ name: create[1], columns, rows: [] });
      continue;
    }
    const insert = /^INSERT INTO (\w+) VALUES (.*)$/is.exec(stmt);
    const t = insert && tables.find((x) => x.name === insert[1]);
    if (!t) throw new Error(`Unsupported setup statement: ${stmt.slice(0, 40)}`);
    t.rows.push(...tuples(insert![2]));
  }
  return tables;
}

function statements(sql: string): string[] {
  const out: string[] = [];
  let cur = '', inStr = false;
  for (const ch of sql) {
    if (ch === "'") inStr = !inStr; // '' inside a string toggles twice, which is right
    if (ch === ';' && !inStr) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

function tuples(values: string): (string | null)[][] {
  const rows: (string | null)[][] = [];
  let row: (string | null)[] | null = null;
  for (const [t] of values.matchAll(/'(?:[^']|'')*'|[(),]|[^\s(),']+/g)) {
    if (t === '(') row = [];
    else if (t === ')') { if (row) rows.push(row); row = null; }
    else if (t !== ',' && row) row.push(t.startsWith("'") ? t.slice(1, -1).replaceAll("''", "'") : /^null$/i.test(t) ? null : t.toLowerCase());
  }
  return rows;
}
