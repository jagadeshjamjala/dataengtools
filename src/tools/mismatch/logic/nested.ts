// Lists of objects inside a column (e.g. orders in a customer record) become child tables of one row per item,
// keyed by the parent key plus an item key, so each item can be compared field by field. Pure.
import { flattenRecord, isPlainObject, parseValue } from './json';
import type { Cell, Pair, Table } from './types';

export const POSITION = '#'; // item key when no field identifies items: their position in the list (1-based)

/** The list items in a cell, or null if the cell is not a JSON list of objects. Blank cells are empty lists. */
export function itemsOf(v: Cell): Record<string, unknown>[] | null {
  if (v === null || v.trim() === '') return [];
  const t = v.trim();
  if (!t.startsWith('[')) return null;
  try {
    const x = parseValue(t);
    return Array.isArray(x) && x.every(isPlainObject) ? (x as Record<string, unknown>[]) : null;
  } catch {
    return null;
  }
}

/** Mapped columns that hold lists of objects on both sides (and at least one item somewhere). */
export function listColumns(a: Table, b: Table, mapping: Pair[], keyCols: Set<string>): Pair[] {
  const isList = (t: Table, c: string) => {
    let any = false;
    for (const v of t.data[t.columns.indexOf(c)]) {
      const items = itemsOf(v);
      if (!items) return false;
      if (items.length) any = true;
    }
    return any;
  };
  return mapping.filter(([ca, cb]) => !keyCols.has(ca) && isList(a, ca) && isList(b, cb));
}

/** One row per list item: parent key columns, the item's position, then the item's flattened fields. */
export function childTable(t: Table, col: string, keys: string[], name: string): Table {
  const keyIdx = keys.map((k) => t.columns.indexOf(k));
  const colIdx = t.columns.indexOf(col);
  const fields: string[] = [];
  const seen = new Set([...keys, POSITION]);
  const rows: Map<string, Cell>[] = [];
  for (let r = 0; r < t.rows; r++) {
    (itemsOf(t.data[colIdx][r]) ?? []).forEach((item, i) => {
      const flat = flattenRecord(item);
      const row = new Map<string, Cell>();
      keys.forEach((k, j) => row.set(k, t.data[keyIdx[j]][r]));
      row.set(POSITION, String(i + 1));
      for (const [f, v] of flat) {
        const name = seen.has(f) && !fields.includes(f) ? `item.${f}` : f; // never shadow a parent key
        if (!fields.includes(name)) { fields.push(name); seen.add(name); }
        row.set(name, v);
      }
      rows.push(row);
    });
  }
  const columns = [...keys, POSITION, ...fields];
  return { name, columns, rows: rows.length, data: columns.map((c) => rows.map((row) => row.get(c) ?? null)) };
}

/**
 * The field that identifies an item within its parent: present in every item on both sides and unique per parent.
 * ID-like names first. Falls back to the position in the list.
 */
export function itemKey(a: Table, b: Table, keys: string[]): string {
  const candidates = a.columns.filter((c) => c !== POSITION && !keys.includes(c) && b.columns.includes(c));
  const ok = (t: Table, c: string) => {
    const vals = t.data[t.columns.indexOf(c)];
    if (vals.some((v) => v === null || v.trim() === '')) return false;
    const seen = new Set<string>();
    for (let r = 0; r < t.rows; r++) {
      const k = [...keys.map((x) => t.data[t.columns.indexOf(x)][r]), vals[r]].join('\u0001');
      if (seen.has(k)) return false;
      seen.add(k);
    }
    return true;
  };
  const hint = (c: string) => (/(^|_|\.)(id|key)$/i.test(c) ? 0 : /id|key|code|number|no$/i.test(c) ? 1 : 2);
  return candidates.filter((c) => ok(a, c) && ok(b, c)).sort((x, y) => hint(x) - hint(y))[0] ?? POSITION;
}
