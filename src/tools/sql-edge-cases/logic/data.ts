// Seeded, small, constraint-aware data: every table gets rows whose join keys match one to one, filter literals are
// hit and missed, and there are no NULLs, duplicates, ties or negatives. Edge cases then change one thing. Pure.
import { colKey, type ColType, type Model } from './model';

export type Value = string | number | boolean | null;
export type DataTable = { key: string; schema: string; name: string; columns: { name: string; type: ColType }[]; rows: Value[][] };
export type Dataset = Map<string, DataTable>;

export const ROWS = 4;

/** mulberry32: small, fast and the same in every browser. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pad = (n: number) => String(n).padStart(2, '0');
export const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const addDays = (iso: string, n: number) => isoDay(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10) + n));
const isNumType = (t: ColType) => t === 'INTEGER' || t === 'BIGINT' || t === 'DECIMAL(12,2)' || t === 'DOUBLE';
const isTimeType = (t: ColType) => t === 'DATE' || t === 'TIMESTAMP' || t === 'TIMESTAMPTZ';

/** Values that hit and miss a column's literals: the literal itself, then values next to it. */
function around(type: ColType, lits: (string | number)[]): Value[] {
  const out: Value[] = [];
  for (const l of lits) {
    if (isNumType(type) && typeof l === 'number') { const d = Math.max(1, Math.round(Math.abs(l) * 0.1)); out.push(l + d, l - d); }
    else if (isTimeType(type) && typeof l === 'string' && /^\d{4}-\d{2}-\d{2}/.test(l)) out.push(l.slice(0, 10), addDays(l.slice(0, 10), 1));
    else out.push(l, `${l}_other`);
  }
  return out;
}

export function generate(m: Model, seed: number, today: string): Dataset {
  const r = rng(seed);
  const keyOf = new Map<string, number>(); // column → key class index
  m.keyClasses.forEach((cls, i) => cls.forEach((k) => keyOf.set(k, i)));
  const ds: Dataset = new Map();
  const baseDay = Date.UTC(2026, 0, 5 + Math.floor(r() * 20));
  for (const t of m.tables.values()) {
    const cols = [...t.columns.values()];
    const data: DataTable = { key: t.key, schema: t.schema, name: t.name, columns: cols.map((c) => ({ name: c.name, type: c.type })), rows: [] };
    // Distinct, positive values per column so nothing ties unless an edge case makes it.
    const amounts = Array.from({ length: ROWS }, (_, i) => Math.round((10 + i * 40 + r() * 35) * 100) / 100);
    for (let i = 0; i < ROWS; i++) {
      data.rows.push(cols.map((c) => {
        const k = colKey(t.key, c.name);
        const cls = keyOf.get(k);
        if (cls !== undefined) {
          const n = m.anti.has(k) && i >= ROWS / 2 ? i + 1 + ROWS : i + 1; // inner side of an anti-join: half its keys match nothing
          return isNumType(c.type) ? n : isTimeType(c.type) ? isoDay(baseDay + n * 86400000) : `K${n}`;
        }
        if (m.relative.has(k)) { const d = addDays(today, -i); return c.type === 'DATE' ? d : `${d} 12:00:00`; }
        const lits = m.pools.get(k);
        if (lits?.length) {
          const vals = around(c.type, lits);
          const v = vals[i % vals.length];
          return c.type === 'TIMESTAMP' || c.type === 'TIMESTAMPTZ' ? (typeof v === 'string' && v.length === 10 ? `${v} 12:00:00` : v) : v;
        }
        switch (c.type) {
          case 'INTEGER': case 'BIGINT': return /(^|_)id$|Id$/.test(c.name) ? 100 + i + 1 : 1 + i * 3 + Math.floor(r() * 3);
          case 'DECIMAL(12,2)': case 'DOUBLE': return amounts[i];
          case 'DATE': return isoDay(baseDay + i * 86400000);
          case 'TIMESTAMP': case 'TIMESTAMPTZ': return `${isoDay(baseDay + i * 86400000)} ${pad(9 + i)}:${pad(Math.floor(r() * 60))}:00`;
          case 'TIME': return `${pad(9 + i)}:00:00`;
          case 'BOOLEAN': return i % 2 === 0;
          default: return `${c.name}_${i + 1}`;
        }
      }));
    }
    ds.set(t.key, data);
  }
  return ds;
}

export const clone = (d: Dataset): Dataset => new Map([...d].map(([k, t]) => [k, { ...t, rows: t.rows.map((r) => [...r]) }]));

export const quote = (id: string) => `"${id.replace(/"/g, '""')}"`;
export const qualified = (t: DataTable) => (t.schema ? `${quote(t.schema)}.${quote(t.name)}` : quote(t.name));

export function literal(v: Value, type: ColType): string {
  if (v === null) return 'NULL';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'NULL';
  const s = `'${v.replace(/'/g, "''")}'`;
  return type === 'DATE' ? `DATE ${s}` : type === 'TIMESTAMP' ? `TIMESTAMP ${s}` : type === 'TIMESTAMPTZ' ? `TIMESTAMPTZ ${s}` : s;
}

/** A cell the user typed: NULL (exactly, any case) is NULL; numbers in numeric columns and true/false in boolean ones become values; the rest stays text and DuckDB casts it on insert. */
export function parseCell(text: string, type: ColType): Value {
  const s = text.trim();
  if (/^null$/i.test(s)) return null;
  if (isNumType(type) && /^-?\d+(\.\d+)?(e-?\d+)?$/i.test(s)) return Number(s);
  if (type === 'BOOLEAN' && /^(true|false)$/i.test(s)) return /^true$/i.test(s);
  return text;
}

/** CREATE + INSERT statements for the sandbox (fully quoted names, so any table or column name works). */
export function setupSql(d: Dataset): string[] {
  const out: string[] = [];
  for (const s of new Set([...d.values()].map((t) => t.schema).filter(Boolean))) out.push(`CREATE SCHEMA IF NOT EXISTS ${quote(s)};`);
  for (const t of d.values()) {
    out.push(`CREATE TABLE ${qualified(t)} (${t.columns.map((c) => `${quote(c.name)} ${c.type}`).join(', ')});`);
    if (t.rows.length) out.push(`INSERT INTO ${qualified(t)} VALUES\n${t.rows.map((r) => `  (${r.map((v, i) => literal(v, t.columns[i].type)).join(', ')})`).join(',\n')};`);
  }
  return out;
}

export function teardownSql(d: Dataset): string[] {
  return [...[...d.values()].map((t) => `DROP TABLE IF EXISTS ${qualified(t)};`), ...[...new Set([...d.values()].map((t) => t.schema).filter(Boolean))].map((s) => `DROP SCHEMA IF EXISTS ${quote(s)} CASCADE;`)];
}
