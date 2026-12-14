// The user's own files as tables for the sandbox: names from the file name, types from the values (whole numbers,
// decimals, ISO dates and timestamps, true/false, else text). The first MAX_FILE_ROWS rows only, because every edge
// case loads the tables again. Pure.
import type { Table } from '../../mismatch/logic/types';
import { parseCell, type DataTable } from './data';
import { tableKey, type ColType } from './model';

export const MAX_FILE_ROWS = 1000;

/** "Orders 2026.csv" → orders_2026. */
export const tableName = (file: string) => {
  const s = file.replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '') || 'file';
  return /^[0-9]/.test(s) ? `t_${s}` : s;
};

function typeOf(values: (string | null)[]): ColType {
  const vs = values.filter((v): v is string => v !== null && v.trim() !== '').map((v) => v.trim());
  if (!vs.length) return 'VARCHAR';
  if (vs.every((v) => /^-?\d{1,18}$/.test(v))) return 'BIGINT';
  if (vs.every((v) => /^-?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(v))) return 'DOUBLE';
  if (vs.every((v) => /^\d{4}-\d{2}-\d{2}$/.test(v))) return 'DATE';
  if (vs.every((v) => /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?$/.test(v))) return 'TIMESTAMP';
  if (vs.every((v) => /^(true|false)$/i.test(v))) return 'BOOLEAN';
  return 'VARCHAR';
}

export function fileTable(t: Table, file: string): DataTable {
  const name = tableName(file);
  const rows = Math.min(t.rows, MAX_FILE_ROWS);
  const columns = t.columns.map((c, j) => ({ name: c, type: typeOf(t.data[j].slice(0, rows)) }));
  return {
    key: tableKey('', name), schema: '', name, columns,
    rows: Array.from({ length: rows }, (_, r) => columns.map((c, j) => { const v = t.data[j][r]; return v === null ? null : c.type === 'VARCHAR' ? v : v.trim() === '' ? null : parseCell(v, c.type); })),
  };
}
