// CREATE TABLE → canonical schema, keeping each dialect's meaning of a type name. Pure.
// Dialect facts checked 2026-12-13 in the vendors' data type docs (see DOCS in sql.ts).
import { tokenize, type Tok } from '../../migration-landmines/logic/tokenize';
import { field, type Dialect, type Field, type Schema } from './model';

const TABLE_PARTS = new Set(['CONSTRAINT', 'PRIMARY', 'UNIQUE', 'FOREIGN', 'CHECK', 'INDEX', 'KEY', 'PERIOD', 'EXCLUDE', 'LIKE']);
const OPTION_STOP = new Set(['NOT', 'NULL', 'PRIMARY', 'UNIQUE', 'CONSTRAINT', 'COLLATE', 'COMMENT', 'REFERENCES', 'CHECK', 'GENERATED', 'OPTIONS', 'IDENTITY', 'AUTOINCREMENT', 'MASKING', 'WITH', 'TAG']);
const AFTER_TABLE_STOP = new Set(['CLUSTER', 'OPTIONS', 'AS', 'TBLPROPERTIES', 'LOCATION', 'USING', 'COMMENT', 'WITH', 'PARTITION', 'PARTITIONED']);

const INT_BITS: Record<string, number> = { TINYINT: 8, BYTEINT: 8, SMALLINT: 16, INT2: 16, SMALLSERIAL: 16, INTEGER: 32, INT: 32, INT4: 32, SERIAL: 32, MEDIUMINT: 24, BIGINT: 64, INT8: 64, BIGSERIAL: 64, INT64: 64, LONG: 64, SHORT: 16, BYTE: 8 };
const DEC = new Set(['DECIMAL', 'NUMERIC', 'NUMBER', 'DEC', 'BIGNUMERIC', 'BIGDECIMAL']);
const STR = new Set(['VARCHAR', 'CHAR', 'CHARACTER', 'NCHAR', 'NVARCHAR', 'TEXT', 'STRING', 'CLOB', 'VARCHAR2', 'NVARCHAR2', 'BPCHAR', 'CITEXT']);
const BIN = new Set(['BYTEA', 'BINARY', 'VARBINARY', 'BYTES', 'BLOB']);
const JSONISH = new Set(['JSON', 'JSONB', 'VARIANT', 'OBJECT', 'SUPER']);

type Parsed = Omit<Field, 'name' | 'path' | 'position' | 'nullable' | 'constraints'> & { nullable?: boolean };

const text = (toks: Tok[], from: number, to: number) =>
  toks.slice(from, to + 1).map((t) => (t.t === 'ident' ? `"${t.v}"` : t.t === 'str' ? `'${t.v}'` : t.v)).join(' ')
    .replace(/\s*([(<])\s*/g, '$1').replace(/\s*([)>])/g, '$1').replace(/\s*,\s*/g, ', ').replace(/\s*:\s*/g, ': ');

/** Index of the '>' closing the '<' at j (parentheses skipped). */
function closeAngle(toks: Tok[], j: number, end: number): number {
  let depth = 0;
  for (let k = j; k <= end; k++) {
    const v = toks[k].v;
    if (v === '(' && toks[k].m > k) k = toks[k].m;
    else if (v === '<') depth++;
    else if (v === '>' && --depth === 0) return k;
  }
  return end;
}

/** Comma-separated parts between from..to (exclusive), skipping (), <>. */
function split(toks: Tok[], from: number, to: number): [number, number][] {
  const parts: [number, number][] = [];
  let start = from, angle = 0;
  for (let k = from; k < to; k++) {
    const v = toks[k].v;
    if (v === '(' && toks[k].m > k) { k = toks[k].m; continue; }
    if (v === '<') angle++;
    if (v === '>') angle--;
    if (v === ',' && angle === 0) { parts.push([start, k]); start = k + 1; }
  }
  if (start < to) parts.push([start, to]);
  return parts;
}

/** Parses a type starting at j; returns the field shape and the index after it. */
function parseType(toks: Tok[], j: number, end: number, dialect: Dialect, path: string): [Parsed, number] {
  const j0 = j;
  let w = toks[j]?.u ?? '';
  if (w === 'DOUBLE' && toks[j + 1]?.u === 'PRECISION') j++;
  if ((w === 'CHARACTER' || w === 'CHAR') && toks[j + 1]?.u === 'VARYING') { w = 'VARCHAR'; j++; }
  if (w === 'BIT' && toks[j + 1]?.u === 'VARYING') j++;
  let nums: number[] = [];
  let max = false;
  if (toks[j + 1]?.v === '(' && toks[j + 1].m > 0) {
    const close = toks[j + 1].m;
    nums = toks.slice(j + 2, close).filter((t) => t.t === 'num').map((t) => Number(t.v));
    max = toks.slice(j + 2, close).some((t) => t.u === 'MAX');
    j = close;
  }
  const done = (p: Parsed): [Parsed, number] => [{ ...p, originalType: text(toks, j0, j) }, j + 1];

  if (toks[j + 1]?.v === '<' && ['STRUCT', 'ARRAY', 'MAP', 'RECORD'].includes(w)) {
    const close = closeAngle(toks, j + 1, end);
    const inner = split(toks, j + 2, close);
    let children: Field[];
    if (w === 'ARRAY') {
      const [p] = parseType(toks, j + 2, close, dialect, `${path}[]`);
      children = [{ ...p, name: 'element', path: `${path}[]`, position: 0, nullable: p.nullable ?? true, constraints: [] }];
    } else if (w === 'MAP') {
      children = inner.map(([s], i) => {
        const [p] = parseType(toks, s, close, dialect, `${path}.${i ? 'value' : 'key'}`);
        return { ...p, name: i ? 'value' : 'key', path: `${path}.${i ? 'value' : 'key'}`, position: i, nullable: p.nullable ?? i > 0, constraints: [] };
      });
    } else {
      children = inner.map(([s, e], i) => column(toks, s, e, dialect, path, i)).filter((f): f is Field => !!f);
    }
    j = close;
    return done({ family: w === 'ARRAY' ? 'array' : w === 'MAP' ? 'map' : 'struct', originalType: '', children });
  }

  if (w === 'TIMESTAMP' || w === 'TIME') {
    // WITH [LOCAL] TIME ZONE / WITHOUT TIME ZONE
    let tz: boolean | undefined;
    if (toks[j + 1]?.u === 'WITH' || toks[j + 1]?.u === 'WITHOUT') {
      tz = toks[j + 1].u === 'WITH';
      j += toks[j + 2]?.u === 'LOCAL' ? 4 : 3;
    }
    if (w === 'TIME') return done({ family: 'time', originalType: '', tz });
    // Plain TIMESTAMP: Postgres and Snowflake (default TIMESTAMP_TYPE_MAPPING) have no zone; BigQuery and Databricks are instants.
    return done({ family: 'timestamp', originalType: '', tz: tz ?? (dialect === 'bigquery' || dialect === 'databricks') });
  }
  if (['TIMESTAMPTZ', 'TIMESTAMP_TZ', 'TIMESTAMP_LTZ', 'DATETIMEOFFSET'].includes(w)) return done({ family: 'timestamp', originalType: '', tz: true });
  if (['TIMESTAMP_NTZ', 'DATETIME', 'DATETIME2', 'SMALLDATETIME'].includes(w)) return done({ family: 'timestamp', originalType: '', tz: false });
  if (w === 'DATE') return done({ family: 'date', originalType: '' });
  if (w === 'BOOLEAN' || w === 'BOOL') return done({ family: 'boolean', originalType: '' });
  if (w in INT_BITS) {
    // Snowflake: every integer name is NUMBER(38,0). BigQuery: every integer name is INT64.
    if (dialect === 'snowflake') return done({ family: 'decimal', originalType: '', precision: 38, scale: 0 });
    return done({ family: 'integer', originalType: '', bits: dialect === 'bigquery' ? 64 : INT_BITS[w] });
  }
  if (DEC.has(w)) {
    if (nums.length) return done({ family: 'decimal', originalType: '', precision: nums[0], scale: nums[1] ?? 0 });
    const def: Record<Dialect, [number | undefined, number | undefined]> = { postgres: [undefined, undefined], snowflake: [38, 0], bigquery: w.startsWith('BIG') ? [76, 38] : [38, 9], databricks: [10, 0] };
    const [precision, scale] = def[dialect];
    return done({ family: 'decimal', originalType: '', precision, scale });
  }
  if (['REAL', 'FLOAT4'].includes(w)) return done({ family: 'float', originalType: '', bits: 32 });
  if (['DOUBLE', 'FLOAT8', 'FLOAT64'].includes(w)) return done({ family: 'float', originalType: '', bits: 64 });
  if (w === 'FLOAT') return done({ family: 'float', originalType: '', bits: dialect === 'databricks' ? 32 : nums[0] !== undefined && nums[0] <= 24 ? 32 : 64 });
  if (STR.has(w)) return done({ family: 'string', originalType: '', length: max ? undefined : nums[0] ?? (w === 'CHAR' || w === 'CHARACTER' || w === 'NCHAR' ? 1 : undefined) });
  if (BIN.has(w)) return done({ family: 'binary', originalType: '', length: nums[0] });
  if (JSONISH.has(w)) return done({ family: 'json', originalType: '' });
  if (w === 'ARRAY') return done({ family: 'array', originalType: '', children: [field({ name: 'element', path: `${path}[]`, family: 'unknown', originalType: 'unknown', position: 0 })] });
  return done({ family: 'unknown', originalType: '' });
}

/** One column (or STRUCT field) definition between s and e (exclusive). */
function column(toks: Tok[], s: number, e: number, dialect: Dialect, parent: string, position: number): Field | null {
  const nameTok = toks[s];
  if (!nameTok || (nameTok.t !== 'word' && nameTok.t !== 'ident')) return null;
  let j = s + 1;
  if (toks[j]?.v === ':') j++; // Databricks STRUCT<a: INT>
  if (j >= e) return null;
  const path = parent ? `${parent}.${nameTok.v}` : nameTok.v;
  const [p, next] = parseType(toks, j, e - 1, dialect, path);
  const f: Field = { ...p, name: nameTok.v, path, position, nullable: true, constraints: [], ...(nameTok.t === 'ident' && { quoted: true }) };
  for (let k = next; k < e; k++) {
    const u = toks[k].u;
    if (u === 'NULL' && toks[k - 1]?.u === 'NOT') f.nullable = false;
    if (u === 'PRIMARY' && toks[k + 1]?.u === 'KEY') { f.nullable = false; f.constraints.push('primary key'); }
    if (u === 'UNIQUE') f.constraints.push('unique');
    if (u === 'DEFAULT') {
      let k2 = k + 1;
      while (k2 < e && !(OPTION_STOP.has(toks[k2].u) && toks[k2].t === 'word')) k2 = toks[k2].v === '(' && toks[k2].m > k2 ? toks[k2].m + 1 : k2 + 1;
      f.defaultValue = text(toks, k + 1, k2 - 1);
      k = k2 - 1;
    }
  }
  return f;
}

export function parseDdl(src: string, dialect: Dialect): Schema {
  const toks = tokenize(src);
  const notes: string[] = [];
  const creates: number[] = [];
  for (let i = 0; i < toks.length; i++) {
    if (toks[i].u !== 'CREATE') continue;
    let k = i + 1;
    while (k < toks.length && toks[k].u !== 'TABLE' && k - i < 8) k++;
    if (toks[k]?.u === 'TABLE') creates.push(k);
  }
  if (!creates.length) throw new Error('no CREATE TABLE statement found');
  if (creates.length > 1) notes.push(`${creates.length - 1} more CREATE TABLE statement(s) ignored: compare one table at a time.`);
  let k = creates[0] + 1;
  if (toks[k]?.u === 'IF') k += 3; // IF NOT EXISTS
  const nameStart = k;
  while (k < toks.length && toks[k].v !== '(' && toks[k].u !== 'AS' && toks[k].v !== ';') k++;
  const name = text(toks, nameStart, k - 1).replace(/\s*\.\s*/g, '.');
  const open = toks[k];
  if (!open || open.v !== '(' || open.m < 0) throw new Error('the CREATE TABLE has no column list in parentheses (CREATE TABLE ... AS SELECT is not supported)');

  const fields: Field[] = [];
  const keyLists: [string, number, number][] = [];
  for (const [s, e] of split(toks, k + 1, open.m)) {
    const u = toks[s]?.u;
    if (TABLE_PARTS.has(u) && toks[s].t === 'word') {
      for (let j = s; j < e; j++) {
        if ((toks[j].u === 'PRIMARY' && toks[j + 1]?.u === 'KEY') || toks[j].u === 'UNIQUE') {
          const p = toks.slice(j, e).findIndex((t) => t.v === '(');
          if (p >= 0) keyLists.push([toks[j].u === 'UNIQUE' ? 'unique' : 'primary key', j + p + 1, toks[j + p].m]);
          break;
        }
      }
      continue;
    }
    const f = column(toks, s, e, dialect, '', fields.length);
    if (f) fields.push(f);
  }
  const byName = (n: string) => fields.find((f) => f.name.toUpperCase() === n.toUpperCase());
  for (const [what, s, e] of keyLists) {
    for (const t of toks.slice(s, e)) {
      const f = (t.t === 'word' || t.t === 'ident') && byName(t.v);
      if (f) { f.constraints.push(what); if (what === 'primary key') f.nullable = false; }
    }
  }
  // PARTITION BY / PARTITIONED BY / CLUSTER BY after the column list: mark the columns named there.
  for (let j = open.m + 1; j < toks.length && toks[j].v !== ';'; j++) {
    if (!['PARTITION', 'PARTITIONED', 'CLUSTER'].includes(toks[j].u) || toks[j + 1]?.u !== 'BY') continue;
    const what = toks[j].u === 'CLUSTER' ? 'cluster key' : 'partition key';
    for (j += 2; j < toks.length && toks[j].v !== ';' && !(AFTER_TABLE_STOP.has(toks[j].u) && toks[j].t === 'word'); j++) {
      const f = (toks[j].t === 'word' || toks[j].t === 'ident') && byName(toks[j].v);
      if (f && !f.constraints.includes(what)) f.constraints.push(what);
    }
    j--;
  }
  if (!fields.length) throw new Error('the CREATE TABLE has no columns');
  return { name, format: 'ddl', dialect, fields, notes };
}
