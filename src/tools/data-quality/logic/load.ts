// Text → table: CSV through the CSV Autopsy scanner, JSON / NDJSON through the mismatch reader. Pure.
// Parquet is read by the DuckDB engine in the UI and arrives here already as a table.
import { looksLikeHeader, resolveDialect } from '../../csv-autopsy/logic/dialect';
import { scan } from '../../csv-autopsy/logic/scan';
import { parseJson } from '../../mismatch/logic/json';
import type { Cell, Table } from '../../mismatch/logic/types';

export const MAX_ROWS = 500_000;
export type Loaded = { table: Table; totalRows: number; malformed: number };

export function loadCsv(text: string, name: string): Loaded {
  const body = text.replace(/^\uFEFF/, '');
  const dialect = resolveDialect(body, { delimiter: 'auto', quote: '"', escape: '"' });
  let header = null as string[] | null;
  let cols: Cell[][] = [];
  let rows = 0, total = 0, malformed = 0;
  scan(body, dialect, (r) => {
    if (r.fields.every((f, i) => f === '' && !r.quoted[i])) return;
    if (!header) {
      header = looksLikeHeader(r.fields) ? r.fields.map((h, j) => h.trim() || `column_${j + 1}`) : r.fields.map((_, j) => `column_${j + 1}`);
      cols = header.map(() => []);
      if (looksLikeHeader(r.fields)) return;
    }
    total++;
    if (r.fields.length !== header.length) { malformed++; return; } // CSV Autopsy explains these
    if (rows >= MAX_ROWS) return;
    r.fields.forEach((v, j) => cols[j].push(r.quoted[j] || v !== '' ? v : null));
    rows++;
  });
  if (!header) throw new Error('the file is empty');
  return { table: { name, columns: header, data: cols, rows }, totalRows: total - malformed, malformed };
}

export function loadJson(text: string, name: string): Loaded {
  const t = parseJson(text, name);
  if (t.rows <= MAX_ROWS) return { table: t, totalRows: t.rows, malformed: 0 };
  return { table: { ...t, data: t.data.map((c) => c.slice(0, MAX_ROWS)), rows: MAX_ROWS }, totalRows: t.rows, malformed: 0 };
}

export const loadText = (text: string, name: string): Loaded => {
  if (text.includes('\u0000')) throw new Error('it has NUL bytes: a binary file, or UTF-16 text (CSV Autopsy reads UTF-16)');
  return /\.(json|ndjson|jsonl)$/i.test(name) || /^\s*[[{]/.test(text) ? loadJson(text, name) : loadCsv(text, name);
};
