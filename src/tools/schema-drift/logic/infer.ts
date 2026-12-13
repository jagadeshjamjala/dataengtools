// Data (CSV, JSON, NDJSON) → inferred schema, keeping the values so they can be checked against a declared schema. Pure.
import { looksLikeHeader, resolveDialect } from '../../csv-autopsy/logic/dialect';
import { scan } from '../../csv-autopsy/logic/scan';
import { dateFamily, isNullish } from '../../csv-autopsy/logic/values';
import { parseJson } from '../../mismatch/logic/json';
import { isNum } from '../../mismatch/logic/parse';
import type { Cell } from '../../mismatch/logic/types';
import { field, type Family, type Field, type Schema } from './model';

export const MAX_ROWS = 200_000;

const isInt = (v: string) => /^[+-]?\d+$/.test(v.trim());
const TZ = /(?:Z|[+-]\d{2}:?\d{2})$/;

/** The narrowest family every non-null value fits; 'unknown' for an all-null column. */
export function inferFamily(vals: Cell[]): Pick<Field, 'family' | 'tz' | 'nullable'> {
  let nulls = 0;
  const present: string[] = [];
  for (const v of vals) (v === null || isNullish(v) ? nulls++ : present.push(v));
  // A sample can prove a column holds nulls, never that it can't.
  const nullable = nulls > 0 ? true : 'unknown';
  if (!present.length) return { family: 'unknown', nullable };
  const all = (f: (v: string) => boolean) => present.every(f);
  let family: Family = 'string';
  let tz: boolean | undefined;
  if (all(isInt)) family = 'integer';
  else if (all((v) => isNum(v) && !/[eE]/.test(v))) family = 'decimal';
  else if (all(isNum)) family = 'float';
  else if (all((v) => /^(true|false)$/i.test(v.trim()))) family = 'boolean';
  else if (all((v) => /^\d{4}-\d{2}-\d{2}$/.test(v.trim()))) family = 'date';
  else if (all((v) => dateFamily(v) !== null)) {
    family = 'timestamp';
    tz = all((v) => TZ.test(v.trim())) ? true : all((v) => !TZ.test(v.trim())) ? false : undefined;
  } else if (all((v) => /^\s*[[{]/.test(v))) family = all((v) => v.trim().startsWith('[')) ? 'array' : 'json';
  return { family, tz, nullable };
}

function fromColumns(name: string, format: Schema['format'], columns: string[], data: Cell[][], rows: number, notes: string[]): Schema {
  const fields = columns.map((c, position) => {
    const inferred = inferFamily(data[position]);
    return field({ name: c, path: c, originalType: `inferred ${inferred.family}`, position, ...inferred });
  });
  return { name, format, fields, notes, data: { rows, columns: new Map(columns.map((c, i) => [c, data[i]])) } };
}

export function inferCsv(text: string, name = 'data'): Schema {
  const dialect = resolveDialect(text, { delimiter: 'auto', quote: '"', escape: '"' });
  let header = null as string[] | null;
  const cols: Cell[][] = [];
  let rows = 0;
  let cut = false;
  scan(text.replace(/^\uFEFF/, ''), dialect, (r) => {
    if (r.fields.length === 1 && r.fields[0] === '') return;
    if (!header) {
      header = looksLikeHeader(r.fields) ? r.fields : r.fields.map((_, j) => `column_${j + 1}`);
      header.forEach(() => cols.push([]));
      if (header === r.fields) return; // a real header row is not data
    }
    if (rows >= MAX_ROWS) { cut = true; return false; }
    header.forEach((_, j) => cols[j].push(r.fields[j] ?? null));
    rows++;
  });
  if (!header) throw new Error('the CSV is empty');
  const notes = [`Inferred from ${rows.toLocaleString('en-US')} CSV rows${cut ? ` (the first ${MAX_ROWS.toLocaleString('en-US')} only)` : ''}. Types are what the values look like, not a declared contract.`];
  return fromColumns(name, 'csv-data', header, cols, rows, notes);
}

export function inferJson(text: string, name = 'data'): Schema {
  const t = parseJson(text, name);
  const rows = Math.min(t.rows, MAX_ROWS);
  const data = t.data.map((c) => c.slice(0, rows));
  const notes = [`Inferred from ${rows.toLocaleString('en-US')} JSON records${t.rows > MAX_ROWS ? ' (the first ones only)' : ''}; nested objects become dotted names. Types are what the values look like, not a declared contract.`];
  return fromColumns(name, 'json-data', t.columns, data, rows, notes);
}
