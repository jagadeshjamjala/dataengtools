// Invented fixture pairs (customers, orders), one per cause, built in code so they stay small and exact.
import type { CauseId } from '../logic/compare';
import type { Cell, Table } from '../logic/types';

const rng = (seed: number) => () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31), seed / 2 ** 31);
const NAMES = ['Ava Patel', 'Liam Chen', 'Noah Garcia', 'Mia Johnson', 'Zoe Kim', 'Ethan Brown', 'Ivy Nguyen', 'Leo Rossi'];

export function table(name: string, columns: string[], rows: Cell[][]): Table {
  return { name, columns, rows: rows.length, data: columns.map((_, c) => rows.map((r) => r[c])) };
}

export function toCsv(t: Table): string {
  const q = (v: Cell) => (v === null ? '' : /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const lines = [t.columns.join(',')];
  for (let r = 0; r < t.rows; r++) lines.push(t.data.map((col) => q(col[r])).join(','));
  return lines.join('\n') + '\n';
}

const pad = (n: number) => String(n).padStart(2, '0');

/** A base value per row for a cause, and how B changes it (every 2nd row differs). */
const CASES: Record<CauseId, { col: string; a: (i: number, r: () => number) => Cell; b: (a: Cell, i: number) => Cell }> = {
  spaces: { col: 'customer_name', a: (i) => NAMES[i % 8], b: (a) => `${a}  ` },
  'null-blank': { col: 'middle_name', a: () => null, b: (_, i) => (i % 4 === 0 ? '' : 'NULL') },
  case: { col: 'status', a: () => 'Shipped', b: () => 'SHIPPED' },
  'leading-zeros': { col: 'zip_code', a: (i) => `00${100 + i}`, b: (a) => a!.replace(/^0+/, '') },
  'date-format': { col: 'order_date', a: (i) => `2026-01-${13 + (i % 15)}`, b: (a) => { const [y, m, d] = a!.split('-'); return `${d}/${m}/${y}`; } },
  'time-zone': { col: 'updated_at', a: (i) => `2026-01-${pad(1 + (i % 28))} ${pad(i % 24)}:15:00`, b: (a) => { const t = new Date(a!.replace(' ', 'T') + 'Z').getTime() + 5 * 3600e3; return new Date(t).toISOString().slice(0, 19).replace('T', ' '); } },
  rounding: { col: 'unit_price', a: (i, r) => (Math.floor(r() * 100000) / 1000 + 0.001).toFixed(3), b: (a) => Number(a).toFixed(2) },
  truncated: { col: 'product_name', a: (i) => `Deluxe ceramic coffee mug ${i}`, b: (a) => a!.slice(0, 12) },
  'sign-scale': { col: 'amount', a: (i) => String(5 + i), b: (a) => String(Number(a) * 100) },
};

export function causePair(id: CauseId, n = 40): { a: Table; b: Table; changed: number } {
  const r = rng(7);
  const c = CASES[id];
  const rowsA: Cell[][] = [];
  const rowsB: Cell[][] = [];
  let changed = 0;
  for (let i = 0; i < n; i++) {
    const v = c.a(i, r);
    const differ = i % 2 === 0;
    let w = differ ? c.b(v, i) : v;
    if (id === 'truncated' && !differ) w = String(v).slice(0, 12) === v ? v : `Mug ${i}`.padEnd(12, 'x').slice(0, 12);
    if (id === 'truncated' && !differ) rowsA.push([String(1000 + i), w]);
    else rowsA.push([String(1000 + i), v]);
    rowsB.push([String(1000 + i), w]);
    if (differ && w !== v) changed++;
  }
  return { a: table('a.csv', ['customer_id', c.col], rowsA), b: table('b.csv', ['customer_id', c.col], rowsB), changed };
}

/** Two causes in one column: half spaces, half case. */
export function mixedPair() {
  const rowsA: Cell[][] = [];
  const rowsB: Cell[][] = [];
  for (let i = 0; i < 40; i++) {
    const v = NAMES[i % 8];
    rowsA.push([String(i), v]);
    rowsB.push([String(i), i % 4 === 0 ? `${v} ` : i % 4 === 1 ? v.toUpperCase() : v]);
  }
  return { a: table('a.csv', ['customer_id', 'customer_name'], rowsA), b: table('b.csv', ['customer_id', 'customer_name'], rowsB) };
}

/** Same keys, unrelated values: nothing should be explained. */
export function randomPair(n = 200) {
  const r = rng(99);
  const word = () => Array.from({ length: 8 }, () => 'abcdefghijklmnopqrstuvwxyz'[Math.floor(r() * 26)]).join('');
  const rowsA: Cell[][] = [];
  const rowsB: Cell[][] = [];
  for (let i = 0; i < n; i++) {
    rowsA.push([String(i), word()]);
    rowsB.push([String(i), word()]);
  }
  return { a: table('a.csv', ['order_id', 'note'], rowsA), b: table('b.csv', ['order_id', 'note'], rowsB) };
}

/** The "Try an example" pair: an orders export from two systems with several causes at once. */
export function examplePair() {
  const rowsA: Cell[][] = [];
  const rowsB: Cell[][] = [];
  for (let i = 0; i < 60; i++) {
    const id = String(5000 + i);
    const ts = `2026-02-${pad(1 + (i % 27))} ${pad(8 + (i % 10))}:30:00`;
    const tsB = new Date(new Date(ts.replace(' ', 'T') + 'Z').getTime() + 5 * 3600e3).toISOString().slice(0, 19).replace('T', ' ');
    const price = (10 + i * 1.237).toFixed(3);
    rowsA.push([id, NAMES[i % 8], i % 3 ? 'Shipped' : 'Pending', `00${200 + i}`, price, ts, String(1 + (i % 4))]);
    rowsB.push([
      i === 7 ? ` ${id}` : id,
      i % 5 === 0 ? `${NAMES[i % 8]} ` : NAMES[i % 8],
      i % 3 ? 'SHIPPED' : 'PENDING',
      String(200 + i),
      i % 4 === 0 ? Number(price).toFixed(2) : price,
      i % 6 === 0 ? ts : tsB,
      i === 11 || i === 23 ? 'N/A' : String(1 + (i % 4)), // a type mismatch: text in a number column
    ]);
  }
  rowsA.push(['5999', 'Ava Patel', 'Pending', '00999', '1.000', '2026-02-28 09:30:00', '1']); // only in A
  rowsB.push(['5060', 'Leo Rossi', 'Shipped', '260', '99.90', '2026-02-28 10:00:00', '1']); // only in B
  rowsB.push(['5061', 'Leo Rossi', 'Shipped', '261', '19.90', '2026-02-28 10:00:00', '2']);
  rowsB.push(['5061', 'Leo Rossi', 'Shipped', '261', '19.90', '2026-02-28 10:00:00', '2']); // duplicate key in B
  const cols = ['order_id', 'customer_name', 'status', 'zip_code', 'unit_price', 'updated_at', 'quantity'];
  return { a: table('orders_source.csv', cols, rowsA), b: table('orders_target.csv', cols.map((c) => (c === 'status' ? 'STATUS' : c)), rowsB) };
}

/** Type mismatch: amount is numbers in A; B has 'N/A' and '-' in 3 of 30 rows. */
export function typePair() {
  const rowsA: Cell[][] = [];
  const rowsB: Cell[][] = [];
  for (let i = 0; i < 30; i++) {
    rowsA.push([String(i), (10 + i).toFixed(2)]);
    rowsB.push([String(i), i === 3 || i === 9 ? 'N/A' : i === 20 ? '-' : (10 + i).toFixed(2)]);
  }
  return { a: table('a.csv', ['order_id', 'amount'], rowsA), b: table('b.csv', ['order_id', 'amount'], rowsB) };
}

/** Distribution shift without row-level causes: B has 25% NULL discounts where A has none, and 30% higher amounts on new keys. */
export function shiftPair() {
  const rowsA: Cell[][] = [];
  const rowsB: Cell[][] = [];
  for (let i = 0; i < 40; i++) {
    rowsA.push([String(i), '0.10', '100']);
    rowsB.push([String(1000 + i), i % 4 === 0 ? null : '0.10', '130']);
  }
  return { a: table('a.csv', ['order_id', 'discount', 'amount'], rowsA), b: table('b.csv', ['order_id', 'discount', 'amount'], rowsB) };
}

/** Revenue difference concentrated in duplicate keys: B loads 5 orders twice, plus one rounding difference. */
export function duplicateTotalPair() {
  const rowsA: Cell[][] = [];
  const rowsB: Cell[][] = [];
  for (let i = 0; i < 20; i++) {
    const amt = (100 + i).toFixed(2);
    rowsA.push([String(i), amt]);
    rowsB.push([String(i), i === 19 ? (100 + i + 0.004).toFixed(3) : amt]);
    if (i < 5) rowsB.push([String(i), amt]);
  }
  return { a: table('a.csv', ['order_id', 'revenue'], rowsA), b: table('b.csv', ['order_id', 'revenue'], rowsB) };
}
