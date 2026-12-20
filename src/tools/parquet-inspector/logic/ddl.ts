// CREATE TABLE from a Parquet schema, per warehouse. Pure. Lossy or widened mappings carry a comment.
// Type references: https://docs.snowflake.com/en/sql-reference/intro-summary-data-types ,
// https://cloud.google.com/bigquery/docs/reference/standard-sql/data-types ,
// https://docs.databricks.com/aws/en/sql/language-manual/sql-ref-datatypes , https://duckdb.org/docs/stable/sql/data_types/overview
import { isColumnName, isTableName, TABLE_RULE } from '../../../lib/sqlName';
import type { SchemaElement } from './footer';
import type { Field } from './inspect';

export type Dialect = 'snowflake' | 'bigquery' | 'databricks' | 'duckdb';
export const DIALECT_NAME: Record<Dialect, string> = { snowflake: 'Snowflake', bigquery: 'BigQuery', databricks: 'Databricks', duckdb: 'DuckDB' };
type T = { type: string; note?: string };

const unitDigits = { MILLIS: 3, MICROS: 6, NANOS: 9 } as const;

function scalar(el: SchemaElement, d: Dialect): T {
  const l = el.logical;
  const pick = (sf: string, bq: string, dbx: string, dk: string): string => ({ snowflake: sf, bigquery: bq, databricks: dbx, duckdb: dk })[d];
  if (l?.kind === 'DECIMAL') {
    const { precision: p, scale: s } = l;
    if (d === 'bigquery') {
      if (s <= 9 && p - s <= 29) return { type: `NUMERIC(${p}, ${s})` };
      if (s <= 38 && p - s <= 38) return { type: `BIGNUMERIC(${p}, ${s})` };
      return { type: 'STRING', note: `DECIMAL(${p},${s}) is too wide for NUMERIC/BIGNUMERIC: read as text` };
    }
    if (p <= 38) return { type: d === 'snowflake' ? `NUMBER(${p}, ${s})` : `DECIMAL(${p}, ${s})` };
    return { type: pick('FLOAT', '', 'STRING', 'DOUBLE'), note: `DECIMAL(${p},${s}) is wider than 38 digits: lossy` };
  }
  if (l?.kind === 'TIMESTAMP' || el.physical === 'INT96') {
    const unit = l?.kind === 'TIMESTAMP' ? l.unit : 'NANOS';
    const utc = l?.kind === 'TIMESTAMP' ? l.utc : true;
    const ns = unit === 'NANOS';
    const note = el.physical === 'INT96' ? 'INT96 (legacy): usually written as UTC by Spark; check the time zone' : undefined;
    const lossy = (n?: string) => ({ note: [note, ns ? 'nanoseconds truncated to microseconds' : undefined, n].filter(Boolean).join('; ') || undefined });
    switch (d) {
      case 'snowflake': return { type: `${utc ? 'TIMESTAMP_TZ' : 'TIMESTAMP_NTZ'}(${unitDigits[unit]})`, note };
      case 'bigquery': return { type: utc ? 'TIMESTAMP' : 'DATETIME', ...lossy() };
      case 'databricks': return { type: utc ? 'TIMESTAMP' : 'TIMESTAMP_NTZ', ...lossy() };
      case 'duckdb': return utc ? { type: 'TIMESTAMPTZ', ...lossy() } : { type: ns ? 'TIMESTAMP_NS' : 'TIMESTAMP', note };
    }
  }
  if (l?.kind === 'TIME') {
    if (d === 'databricks') return { type: 'STRING', note: 'Databricks has no TIME type' };
    if (d === 'snowflake') return { type: `TIME(${unitDigits[l.unit]})` };
    return { type: 'TIME', note: l.unit === 'NANOS' ? 'nanoseconds truncated to microseconds' : undefined };
  }
  if (l?.kind === 'DATE') return { type: 'DATE' };
  if (l?.kind === 'INTEGER' && !l.signed) {
    if (d === 'duckdb') return { type: { 8: 'UTINYINT', 16: 'USMALLINT', 32: 'UINTEGER', 64: 'UBIGINT' }[l.bits] ?? 'UBIGINT' };
    if (l.bits === 64) return { type: pick('NUMBER(20, 0)', 'NUMERIC(20, 0)', 'DECIMAL(20, 0)', ''), note: 'unsigned 64-bit: no unsigned type, widened to a 20-digit decimal' };
    if (d === 'databricks') return { type: { 8: 'SMALLINT', 16: 'INT', 32: 'BIGINT' }[l.bits] ?? 'BIGINT', note: 'unsigned: widened to the next signed type' };
    return { type: pick('INTEGER', 'INT64', '', '') };
  }
  if (l?.kind === 'STRING' || l?.kind === 'ENUM') return { type: pick('VARCHAR', 'STRING', 'STRING', 'VARCHAR') };
  if (l?.kind === 'JSON') return { type: pick('VARIANT', 'JSON', 'STRING', 'JSON') };
  if (l?.kind === 'UUID') return { type: pick('VARCHAR', 'STRING', 'STRING', 'UUID'), note: d === 'duckdb' ? undefined : 'UUID stored as 16 bytes: convert to text on load' };
  if (l?.kind === 'FLOAT16') return { type: pick('FLOAT', 'FLOAT64', 'FLOAT', 'FLOAT') };
  switch (el.physical) {
    case 'BOOLEAN': return { type: pick('BOOLEAN', 'BOOL', 'BOOLEAN', 'BOOLEAN') };
    case 'INT32': {
      const bits = l?.kind === 'INTEGER' ? l.bits : 32;
      if (d === 'databricks' || d === 'duckdb') return { type: bits === 8 ? 'TINYINT' : bits === 16 ? 'SMALLINT' : d === 'duckdb' ? 'INTEGER' : 'INT' };
      return { type: pick('INTEGER', 'INT64', '', '') };
    }
    case 'INT64': return { type: pick('BIGINT', 'INT64', 'BIGINT', 'BIGINT') };
    case 'FLOAT': return { type: pick('FLOAT', 'FLOAT64', 'FLOAT', 'FLOAT') };
    case 'DOUBLE': return { type: pick('FLOAT', 'FLOAT64', 'DOUBLE', 'DOUBLE') };
    default: return { type: pick('BINARY', 'BYTES', 'BINARY', 'BLOB') };
  }
}

/** The element of a LIST group (3-level standard layout, with the legacy 2-level layouts). */
const listElement = (f: Field): Field | undefined => {
  const rep = f.children[0];
  if (!rep) return undefined;
  return !rep.children.length || rep.children.length > 1 || rep.name === 'array' || rep.name === `${f.name}_tuple` ? rep : rep.children[0];
};

/** A field's type, or null when a nested name can't be written safely (the column is skipped). */
function fieldType(f: Field, d: Dialect, notes: string[]): string | null {
  const kind = f.el.logical?.kind;
  const wrapRepeated = (t: string) => (f.el.repetition === 'repeated' && kind !== 'LIST' ? arrayOf(t) : t);
  const arrayOf = (t: string) => (d === 'snowflake' ? 'ARRAY' : d === 'duckdb' ? `${t}[]` : `ARRAY<${t}>`);
  if (kind === 'LIST') {
    const e = listElement(f);
    const t = e && fieldType({ ...e, el: { ...e.el, repetition: 'optional' } }, d, notes);
    if (t === null || t === undefined) return null;
    if (d === 'bigquery' && t.startsWith('ARRAY<')) notes.push('BigQuery has no array of arrays: wrap the inner array in a STRUCT');
    return arrayOf(t);
  }
  if (kind === 'MAP') {
    const kv = f.children[0];
    const [k, v] = kv?.children ?? [];
    const kt = k && fieldType(k, d, notes), vt = v ? fieldType({ ...v, el: { ...v.el, repetition: 'optional' } }, d, notes) : 'STRING';
    if (!kt || vt === null) return null;
    if (d === 'snowflake') return 'OBJECT';
    if (d === 'bigquery') { notes.push('BigQuery has no MAP: written as an array of key/value structs'); return `ARRAY<STRUCT<key ${kt}, value ${vt}>>`; }
    return d === 'duckdb' ? `MAP(${kt}, ${vt})` : `MAP<${kt}, ${vt}>`;
  }
  if (f.children.length) {
    if (d === 'snowflake') return wrapRepeated('OBJECT');
    const parts: string[] = [];
    for (const c of f.children) {
      if (!isColumnName(c.name) || c.name.startsWith('"')) return null;
      const t = fieldType(c, d, notes);
      if (t === null) return null;
      parts.push(d === 'databricks' ? `${c.name}: ${t}` : `${c.name} ${t}`);
    }
    return wrapRepeated(d === 'duckdb' ? `STRUCT(${parts.join(', ')})` : `STRUCT<${parts.join(', ')}>`);
  }
  const s = scalar(f.el, d);
  if (s.note) notes.push(s.note);
  return wrapRepeated(s.type);
}

export type Ddl = { sql: string; skipped: number } | { error: string };

export function toDdl(fields: Field[], table: string, d: Dialect): Ddl {
  if (!isTableName(table)) return { error: `The table name must be ${TABLE_RULE}.` };
  const lines: string[] = [];
  let skipped = 0;
  for (const f of fields) {
    // A name that isn't plain letters, digits, _ and $ is skipped and never printed (it is file content).
    if (!isColumnName(f.name) || f.name.startsWith('"')) { skipped++; continue; }
    const notes: string[] = [];
    const t = fieldType(f, d, notes);
    if (t === null) { skipped++; continue; }
    const nn = f.el.repetition === 'required' ? ' NOT NULL' : '';
    lines.push(`  ${f.name} ${t}${nn}${notes.length ? ` -- ${[...new Set(notes)].join('; ')}` : ''}`);
  }
  if (!lines.length) return { error: 'No column has a name that can be written without quoting.' };
  // The comma goes before any comment.
  const body = lines.map((l, i) => (i < lines.length - 1 ? l.replace(/( --|$)/, ',$1') : l)).join('\n');
  const tbl = d === 'bigquery' || d === 'databricks' ? table.replace(/"/g, '`') : table;
  const head = `-- ${DIALECT_NAME[d]} table for this Parquet file. Lossy or widened types are marked with a comment.\n` +
    (skipped ? `-- ${skipped} column${skipped > 1 ? 's were' : ' was'} skipped: ${skipped > 1 ? 'their names need' : 'its name needs'} quoting.\n` : '');
  return { sql: `${head}CREATE TABLE ${tbl} (\n${body}\n);`, skipped };
}
