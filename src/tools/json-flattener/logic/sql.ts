// SQL for a Plan in four dialects. Pure. The DuckDB output is run in tests and must equal flatten.ts's rows.
import { isColumnName, isTableName, COLUMN_RULE, TABLE_RULE } from '../../../lib/sqlName';
import { isSimpleKey, roleOf } from './infer';
import type { Column, Explode, Plan } from './flatten';

export type Dialect = 'snowflake' | 'bigquery' | 'databricks' | 'duckdb';
export const DIALECT_NAME: Record<Dialect, string> = { snowflake: 'Snowflake', bigquery: 'BigQuery', databricks: 'Databricks', duckdb: 'DuckDB' };
export type Options = { dialect: Dialect; table: string; column: string; parsed: boolean; target: string };
export type Sql = { select: string; ctas: string; notes: string[] } | { error: string };

// Checked 2026-12-20 against each vendor's docs:
// Snowflake https://docs.snowflake.com/en/user-guide/querying-semistructured#dot-notation (keys case-sensitive; "quoted" keys,
//   ['bracket'] notation), https://docs.snowflake.com/en/sql-reference/functions/flatten#arguments (OUTER => TRUE keeps a row
//   with NULLs for an empty array), #usage-notes (chained LATERAL FLATTEN).
// Databricks https://docs.databricks.com/aws/en/semi-structured/variant#sql-shorthand-for-variant_get (['key'] escapes any
//   character; field names case-sensitive), https://docs.databricks.com/aws/en/sql/language-manual/functions/variant_explode_outer
//   (one row of NULLs for an empty or NULL array; Databricks Runtime 15.4 LTS+ for VARIANT). Chosen over from_json(...,
//   'ARRAY<STRING>'), whose docs don't say an object element stays JSON text.
// DuckDB: run on every test fixture (tests/json-flattener.test.ts).
// BigQuery (docs read 2026-12-20): https://docs.cloud.google.com/bigquery/docs/reference/standard-sql/json_functions
//   #json_value (STRING or JSON input; NULL for an object, array or JSON null), #json_query (JSON-formatted STRING from a
//   STRING, JSON from JSON: hence TO_JSON_STRING), #json_query_array, #JSONPath_format ("double quotes to escape invalid
//   JSONPath characters", e.g. $."a.b"; a " or \ inside a quoted key has no documented escape: noted when used),
//   query-syntax#unnest_operator ("NULL and empty arrays produce zero rows": LEFT JOIN keeps the row, CROSS JOIN drops it),
//   conversion_functions#safe_casting. Not run in BigQuery.
export const DOCS: Record<Dialect, string> = {
  snowflake: 'https://docs.snowflake.com/en/sql-reference/functions/flatten',
  bigquery: 'https://docs.cloud.google.com/bigquery/docs/reference/standard-sql/json_functions',
  databricks: 'https://docs.databricks.com/aws/en/sql/language-manual/functions/variant_explode_outer',
  duckdb: 'https://duckdb.org/docs/stable/data/json/json_functions',
};

const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;
/** A JSONPath ($.a."b c") for DuckDB and BigQuery. */
const jsonPath = (rel: string[], suffix = '') =>
  '$' + rel.map((k) => (isSimpleKey(k) ? `.${k}` : `."${k.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`)).join('') + suffix;

/** A name checked by sqlName, with "quoted" parts written as `backticks` where the dialect quotes that way. */
const name = (d: Dialect, s: string) => (d === 'bigquery' || d === 'databricks' ? s.replace(/"/g, '`') : s);

export function toSql(p: Plan, o: Options): Sql {
  if (!isTableName(o.table)) return { error: `The table name must be ${TABLE_RULE}.` };
  if (!isTableName(o.target)) return { error: `The new table name must be ${TABLE_RULE}.` };
  if (!isColumnName(o.column)) return { error: `The JSON column name must be ${COLUMN_RULE}.` };
  if (!p.columns.length) return { error: 'Choose at least one field.' };
  const d = o.dialect;
  const notes: string[] = [];
  const col = name(d, o.column);
  const base = (e: Explode | null) => (e ? (d === 'snowflake' || d === 'databricks' ? `${e.alias}.value` : d === 'duckdb' ? `${e.alias}.v` : e.alias) : `t.${col}`);

  // Snowflake: src:a."b c"; a key with a double quote switches the whole path to ['bracket'] notation.
  const snowPath = (b: string, rel: string[]) =>
    !rel.length ? b : rel.some((k) => k.includes('"')) ? b + rel.map((k) => `[${lit(k)}]`).join('')
      : `${b}:` + rel.map((k) => (isSimpleKey(k) ? k : `"${k}"`)).join('.');
  // Databricks VARIANT: v:a.b, with ['key'] for anything else. A key with a single quote has no documented escape.
  const dbxPath = (b: string, rel: string[]) =>
    !rel.length ? b : `${b}:` + rel.map((k, i) => (isSimpleKey(k) ? (i ? `.${k}` : k) : `[${lit(k)}]`)).join('');
  const awkward = (rel: string[]) => d === 'databricks' && rel.some((k) => k.includes("'") || k.includes('\\'));

  const expr = (c: Column): string | null => {
    const b = base(c.scope);
    if (awkward(c.rel)) return null;
    switch (d) {
      case 'duckdb': {
        const e = `json_extract_string(${b}, ${lit(jsonPath(c.rel))})`;
        return c.type === 'string' ? e : `CAST(${e} AS ${{ bigint: 'BIGINT', double: 'DOUBLE', boolean: 'BOOLEAN' }[c.type]})`;
      }
      case 'snowflake':
        return `${snowPath(b, c.rel)}::${{ string: 'STRING', bigint: 'NUMBER', double: 'FLOAT', boolean: 'BOOLEAN' }[c.type]}`;
      case 'databricks':
        return `${dbxPath(b, c.rel)}::${{ string: 'STRING', bigint: 'BIGINT', double: 'DOUBLE', boolean: 'BOOLEAN' }[c.type]}`;
      case 'bigquery': {
        // JSON_VALUE gives NULL for an object or array, so those are read as JSON text with JSON_QUERY.
        if (roleOf(c.node) !== 'leaf') return o.parsed ? `TO_JSON_STRING(JSON_QUERY(${b}, ${lit(jsonPath(c.rel))}))` : `JSON_QUERY(${b}, ${lit(jsonPath(c.rel))})`;
        const e = `JSON_VALUE(${b}, ${lit(jsonPath(c.rel))})`;
        return c.type === 'string' ? e : `SAFE_CAST(${e} AS ${{ bigint: 'INT64', double: 'FLOAT64', boolean: 'BOOL' }[c.type]})`;
      }
    }
  };

  const select: string[] = [];
  for (const c of p.columns) {
    const e = expr(c);
    if (e === null) { select.push(`  -- skipped ${c.name}: its key has a quote or backslash, which Databricks paths have no documented escape for`); continue; }
    const why = c.node.bigint ? ' -- big integer: text, so no digit is lost' : c.type === 'string' && c.node.kinds && Object.keys(c.node.kinds).filter((k) => k !== 'null').length > 1 ? ' -- mixed types: text' : '';
    select.push(`  ${e} AS ${c.name},${why}`);
  }
  // The last real select item has no trailing comma (comments stay after it).
  const last = select.map((s) => s.trimStart().startsWith('--')).lastIndexOf(false);
  if (last < 0) return { error: 'None of the chosen fields can be written in this dialect.' };
  select[last] = select[last].replace(/,( --|$)/, '$1');

  const from: string[] = [];
  const table = name(d, o.table);
  if (!o.parsed && (d === 'snowflake' || d === 'databricks')) from.push(`FROM (SELECT ${d === 'snowflake' ? 'PARSE_JSON' : 'parse_json'}(${col}) AS ${col} FROM ${table}) t`);
  else from.push(`FROM ${table} t`);
  const join = (e: Explode) => {
    const b = base(e.parent);
    switch (d) {
      case 'duckdb':
        from.push(`${p.outer ? 'LEFT JOIN' : 'JOIN'} LATERAL (SELECT unnest(json_extract(${b}, ${lit(jsonPath(e.rel, '[*]'))})) AS v) ${e.alias} ON TRUE`);
        break;
      case 'snowflake':
        from.push(`, LATERAL FLATTEN(input => ${snowPath(b, e.rel)}${p.outer ? ', OUTER => TRUE' : ''}) ${e.alias}`);
        break;
      case 'databricks':
        if (awkward(e.rel)) { from.push(`-- can't explode ${e.alias}: its key has a quote or backslash`); break; }
        from.push(`, LATERAL ${p.outer ? 'variant_explode_outer' : 'variant_explode'}(${dbxPath(b, e.rel)}) AS ${e.alias}`);
        break;
      case 'bigquery':
        from.push(`${p.outer ? 'LEFT JOIN' : 'CROSS JOIN'} UNNEST(JSON_QUERY_ARRAY(${b}, ${lit(jsonPath(e.rel))})) AS ${e.alias}`);
        break;
    }
    e.children.forEach(join);
  };
  p.explodes.forEach(join);

  if (d === 'bigquery') {
    notes.push("BigQuery: follows Google's docs but was not run in BigQuery. Run it on a few rows first.");
    const odd = (rel: string[]) => rel.some((k) => k.includes('"') || k.includes('\\'));
    if (p.columns.some((c) => odd(c.rel)) || p.explodes.some(function any(e): boolean { return odd(e.rel) || e.children.some(any); }))
      notes.push('BigQuery: a key with a double quote or backslash is escaped as \\" and \\\\ here; Google\'s docs don\'t say how to write those. Check that field.');
  }
  if (d === 'databricks') notes.push('Databricks: uses the VARIANT type (Databricks Runtime 15.4 LTS or later).');
  if (d === 'snowflake') notes.push('Snowflake: JSON keys are case-sensitive; this SQL keeps them as written.');
  if (p.columns.some((c) => c.node.bigint)) notes.push('Integers beyond 2^53 are read as text, so no digit is lost. Check the warehouse keeps them exact before casting.');

  const head = `-- ${DIALECT_NAME[d]}. Generated by JSON Flattener. Syntax: ${DOCS[d]}\n`;
  const body = `SELECT\n${select.join('\n')}\n${from.join('\n')};`;
  return { select: head + body, ctas: `${head}CREATE TABLE ${name(d, o.target)} AS\n${body}`, notes };
}
