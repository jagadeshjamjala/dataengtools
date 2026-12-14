// Assertions: what the user says the query must do. Each one becomes a SELECT over the query's result (a CTE named
// "result") that returns the rows breaking it, so "no rows" means it holds. Pure; the SQL runs in the sandbox, and the
// composed text is parsed again there (one SELECT only) before it runs.
import { quote, type Dataset } from './data';
import type { Verdict } from './investigate';

export type Agg = 'sum' | 'count' | 'min' | 'max';
export type Assertion = { id: number } & (
  | { kind: 'row_count'; min?: number; max?: number }
  | { kind: 'unique'; columns: string[] }
  | { kind: 'not_null'; column: string }
  | { kind: 'range'; column: string; min?: string; max?: string }
  | { kind: 'relationship'; column: string; table: string; tableColumn: string } // result.column values exist in table.tableColumn
  | { kind: 'aggregate'; agg: Agg; column: string; value?: string; table?: string; tableColumn?: string; tableAgg?: Agg }
  | { kind: 'custom'; sql: string }
);
export type AssertionKind = Assertion['kind'];

export const KIND_LABEL: Record<AssertionKind, string> = {
  row_count: 'Row count', unique: 'Unique', not_null: 'Not NULL', range: 'Range', relationship: 'Exists in a table',
  aggregate: 'Aggregate equals', custom: 'Custom SQL',
};

const AGGS = new Set<Agg>(['sum', 'count', 'min', 'max']);
const num = (s: string) => /^-?\d+(\.\d+)?$/.test(s.trim());
/** A bound the user typed: a number as is, anything else (a date, text) as a string literal DuckDB casts. */
const bound = (s: string) => (num(s) ? s.trim() : `'${s.replace(/'/g, "''")}'`);

export function describe(a: Assertion, tableName: (key: string) => string = (k) => k): string {
  switch (a.kind) {
    case 'row_count': return a.min !== undefined && a.min === a.max ? `exactly ${a.min} row(s)` : `${a.min ?? 0} to ${a.max ?? 'any number of'} rows`;
    case 'unique': return `${a.columns.join(', ')} unique`;
    case 'not_null': return `${a.column} never NULL`;
    case 'range': return `${a.column} ${a.min !== undefined ? `≥ ${a.min}` : ''}${a.min !== undefined && a.max !== undefined ? ' and ' : ''}${a.max !== undefined ? `≤ ${a.max}` : ''}`;
    case 'relationship': return `every ${a.column} exists in ${tableName(a.table)}.${a.tableColumn}`;
    case 'aggregate': return `${a.agg.toUpperCase()}(${a.column}) = ${a.value !== undefined ? a.value : `${(a.tableAgg ?? a.agg).toUpperCase()}(${tableName(a.table!)}.${a.tableColumn})`}`;
    case 'custom': return 'custom SQL returns no rows';
  }
}

/** Why an assertion can't be built (missing column, bad number…), or null when it is fine. */
export function problem(a: Assertion, columns: string[], data: Dataset): string | null {
  const has = (c: string) => columns.includes(c);
  const col = (c: string, t: string) => data.get(t)?.columns.some((x) => x.name === c);
  switch (a.kind) {
    case 'row_count': return a.min === undefined && a.max === undefined ? 'Give a minimum, a maximum or both.' : [a.min, a.max].some((n) => n !== undefined && (!Number.isInteger(n) || n < 0)) ? 'Row counts are whole numbers, 0 or more.' : null;
    case 'unique': return !a.columns.length ? 'Pick at least one column.' : a.columns.every(has) ? null : 'A column is not in the result.';
    case 'not_null': return has(a.column) ? null : 'The column is not in the result.';
    case 'range': return !has(a.column) ? 'The column is not in the result.' : a.min === undefined && a.max === undefined ? 'Give a minimum, a maximum or both.' : null;
    case 'relationship': return !has(a.column) ? 'The column is not in the result.' : !col(a.tableColumn, a.table) ? 'Pick a table column.' : null;
    case 'aggregate':
      if (!AGGS.has(a.agg) || (a.tableAgg && !AGGS.has(a.tableAgg))) return 'Unknown aggregate.';
      if (!has(a.column)) return 'The column is not in the result.';
      if (a.value !== undefined) return num(a.value) ? null : 'The expected value must be a number.';
      return a.table && a.tableColumn && col(a.tableColumn, a.table) ? null : 'Give a number or pick a table column.';
    case 'custom': return a.sql.trim() ? null : 'Write a SELECT that returns the rows that break the rule.';
  }
}

/** The SELECT (after "WITH result AS (query)") that returns the rows breaking the assertion. */
function check(a: Assertion, data: Dataset): string {
  const q = quote;
  const t = (key: string) => { const x = data.get(key)!; return x.schema ? `${q(x.schema)}.${q(x.name)}` : q(x.name); };
  switch (a.kind) {
    case 'row_count': {
      const c = [a.min !== undefined ? `COUNT(*) < ${a.min}` : '', a.max !== undefined ? `COUNT(*) > ${a.max}` : ''].filter(Boolean).join(' OR ');
      return `SELECT COUNT(*) AS row_count FROM result HAVING ${c}`;
    }
    case 'unique': { const cols = a.columns.map(q).join(', '); return `SELECT ${cols}, COUNT(*) AS copies FROM result GROUP BY ${cols} HAVING COUNT(*) > 1`; }
    case 'not_null': return `SELECT * FROM result WHERE ${q(a.column)} IS NULL`;
    case 'range': {
      const c = [a.min !== undefined ? `${q(a.column)} < ${bound(a.min)}` : '', a.max !== undefined ? `${q(a.column)} > ${bound(a.max)}` : ''].filter(Boolean).join(' OR ');
      return `SELECT * FROM result WHERE ${c}`;
    }
    case 'relationship':
      return `SELECT * FROM result AS r WHERE r.${q(a.column)} IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ${t(a.table)} AS p WHERE p.${q(a.tableColumn)} = r.${q(a.column)})`;
    case 'aggregate': {
      const right = a.value !== undefined ? a.value.trim() : `(SELECT ${(a.tableAgg ?? a.agg).toUpperCase()}(${q(a.tableColumn!)}) FROM ${t(a.table!)})`;
      return `SELECT got, expected FROM (SELECT ${a.agg.toUpperCase()}(${q(a.column)}) AS got, ${right} AS expected FROM result) AS x WHERE got IS DISTINCT FROM expected`;
    }
    case 'custom': return a.sql.trim().replace(/;\s*$/, '');
  }
}

/** The full query that runs: the user's query as a CTE named result, then the check. */
export const checkSql = (a: Assertion, query: string, data: Dataset) => `WITH result AS (\n${query}\n)\n${check(a, data)}`;

/** Rows in one result and not the other (multiplicity and NULLs count): "no rows" means the two queries agree. */
export const equivalenceSql = (query: string, reference: string) =>
  `WITH result AS (\n${query}\n), reference AS (\n${reference}\n)\n(SELECT 'only in your query' AS side, * FROM (SELECT * FROM result EXCEPT ALL SELECT * FROM reference))\nUNION ALL\n(SELECT 'only in the reference' AS side, * FROM (SELECT * FROM reference EXCEPT ALL SELECT * FROM result))`;

/** The query (or reference) breaks something it was told to do on this data. Only this makes it "incorrect". */
export const broken = (v?: Verdict[]) => !!v?.some((x) => x.failing && !('error' in x.failing) && x.failing.rows.length > 0);
