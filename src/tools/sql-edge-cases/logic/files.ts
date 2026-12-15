// The user's own files as tables for the sandbox: names from the file name, types from the values (whole numbers,
// decimals, ISO dates and timestamps, true/false, else text). The first MAX_FILE_ROWS rows only, because every edge
// case loads the tables again. Pure.
import { parseTs } from '../../mismatch/logic/parse';
import type { Table } from '../../mismatch/logic/types';
import { isColumnName } from '../../../lib/sqlName';
import { parseCell, quote, type DataTable } from './data';
import { tableKey, type ColType } from './model';

export const MAX_FILE_ROWS = 1000;

/** "Orders 2026.csv" → orders_2026. */
export const tableName = (file: string) => {
  const s = file.replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '') || 'file';
  return /^[0-9]/.test(s) ? `t_${s}` : s;
};

const TYPES: [ColType, (v: string) => boolean][] = [
  ['BIGINT', (v) => /^-?\d{1,18}$/.test(v)],
  ['DOUBLE', (v) => /^-?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(v)],
  // Shape and a real calendar day: 2026-02-30 would make DuckDB refuse the whole table.
  ['DATE', (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && parseTs(v) !== null],
  ['TIMESTAMP', (v) => /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?$/.test(v) && parseTs(v) !== null],
  ['BOOLEAN', (v) => /^(true|false)$/i.test(v)],
];
const present = (values: (string | null)[]) => values.filter((v): v is string => v !== null && v.trim() !== '').map((v) => v.trim());

function typeOf(values: (string | null)[]): ColType {
  const vs = present(values);
  return (vs.length && TYPES.find(([, ok]) => vs.every(ok))?.[0]) || 'VARCHAR';
}

/** Text columns that are mostly one type (80%+): which type, how many values block it and the first one. Shown on
 *  screen only, so a query that needs a cast says why. */
export function textColumnNotes(t: Table, table: DataTable): string[] {
  const out: string[] = [];
  table.columns.forEach((c, j) => {
    if (c.type !== 'VARCHAR') return;
    const vs = present(t.data[j].slice(0, table.rows.length));
    for (const [type, ok] of TYPES) {
      const bad = vs.filter((v) => !ok(v));
      if (bad.length && bad.length <= vs.length * 0.2) {
        const first = bad[0].length > 40 ? `${bad[0].slice(0, 40)}…` : bad[0];
        out.push(`${c.name} is text, not ${type}: ${bad.length} of ${vs.length} values ${bad.length > 1 ? "don't" : "doesn't"} fit, first "${first}". Use TRY_CAST(${isColumnName(c.name) ? c.name : quote(c.name)} AS ${type}): values that can't be cast become NULL.`);
        return;
      }
    }
  });
  return out;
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
