// Reads a file for masking and records how it was read, so the Python script reads it the same way. Masking never
// works on a sample: a file over the row limit is refused rather than masked in part. Pure.
import { resolveDialect } from '../../csv-autopsy/logic/dialect';
import { loadText, MAX_ROWS } from '../../data-quality/logic/load';
import type { Table } from '../../mismatch/logic/types';
import type { FileFormat } from './python';

export type MaskFile = { table: Table; malformed: number; format: FileFormat };

export function loadForMasking(text: string, name: string): MaskFile {
  const l = loadText(text, name);
  if (l.totalRows > l.table.rows) throw new Error(`over ${MAX_ROWS.toLocaleString('en-US')} rows: masking needs every row, so split the file first`);
  const json = /\.(json|ndjson|jsonl)$/i.test(name) || /^\s*[[{]/.test(text);
  if (json) return { table: l.table, malformed: 0, format: { delimiter: ',', header: true, json: true } };
  const body = text.replace(/^﻿/, '');
  const dialect = resolveDialect(body, { delimiter: 'auto', quote: '"', escape: '"' });
  // The loader names columns column_1… only when the first row isn't a header.
  const header = !l.table.columns.every((c, j) => c === `column_${j + 1}`);
  return { table: l.table, malformed: l.malformed, format: { delimiter: dialect.delimiter, header, json: false } };
}
