// Join Explosion Detective: what a join does to row counts and totals, computed exactly from both tables. Pure.
import type { Cell, Pair, Table } from '../../mismatch/logic/types';
import { decimalsOf, fromUnits, toUnits } from './decimal';

export type JoinType = 'inner' | 'left';
export type Relationship = '1:1' | '1:N' | 'N:1' | 'N:M';
export type FanKey = { key: string[]; leftRows: number; rightRows: number; extra: number };
export type Grain =
  | { kind: 'exact-duplicates'; keys: number }
  | { kind: 'varies'; columns: { name: string; keys: number }[]; keys: number };
/** Exact decimal strings ("-1234.50"), summed without rounding; non-numbers count as 0. */
export type Measure = { column: string; scale: number; before: string; after: string; fromDuplicates: string; fromUnmatched: string };
export type JoinReport = {
  join: JoinType;
  rows: { left: number; right: number; after: number };
  relationship: Relationship;
  /** Right keys that appear more than once and match left rows: the rows they add. */
  fanOut: { keys: number; extra: number; maxRows: number; top: FanKey[] };
  /** Left keys that appear more than once and match right rows (only matters with a 1:N or N:M right side). */
  leftDuplicateKeys: number;
  grain: Grain | null;
  unmatched: { leftRows: number; leftNullKey: number; rightKeys: number; rightRows: number; fixableByNormalizing: number };
  measure: Measure | null;
};

const SEP = '\u0001';
const TOP = 10;
const norm = (v: string) => { const t = v.trim().toUpperCase(); return /^\d+$/.test(t) ? t.replace(/^0+(?=\d)/, '') : t; };

/** Rows per key. Keys with a NULL part are kept apart: in SQL they never match. */
function index(t: Table, cols: string[]) {
  const idx = cols.map((c) => t.columns.indexOf(c));
  if (idx.some((i) => i < 0)) throw new Error(`Unknown key column in ${t.name}`);
  const byKey = new Map<string, number[]>();
  let nullKey = 0;
  for (let r = 0; r < t.rows; r++) {
    const parts = idx.map((i) => t.data[i][r]);
    if (parts.some((p) => p === null)) { nullKey++; continue; }
    const k = parts.join(SEP);
    const list = byKey.get(k);
    if (list) list.push(r);
    else byKey.set(k, [r]);
  }
  return { byKey, nullKey };
}

/** Columns whose values differ between rows that share a right key, i.e. what makes the right table finer than the key. */
function grainOf(right: Table, dupRows: number[][], keyCols: string[]): Grain | null {
  if (!dupRows.length) return null;
  const others = right.columns.filter((c) => !keyCols.includes(c));
  const varies = new Map<string, number>();
  let exact = 0;
  for (const rows of dupRows) {
    let any = false;
    for (const c of others) {
      const vals = right.data[right.columns.indexOf(c)];
      if (rows.some((r) => vals[r] !== vals[rows[0]])) { varies.set(c, (varies.get(c) ?? 0) + 1); any = true; }
    }
    if (!any) exact++;
  }
  if (!varies.size) return { kind: 'exact-duplicates', keys: exact };
  const columns = [...varies].map(([name, keys]) => ({ name, keys })).sort((a, b) => b.keys - a.keys || a.name.localeCompare(b.name));
  return { kind: 'varies', columns, keys: dupRows.length };
}

export function analyzeJoin(left: Table, right: Table, keys: Pair[], join: JoinType, measure?: string): JoinReport {
  if (!keys.length) throw new Error('Pick at least one join key.');
  const L = index(left, keys.map((k) => k[0]));
  const R = index(right, keys.map((k) => k[1]));
  const col = measure ? left.data[left.columns.indexOf(measure)] : null;
  const scale = col ? col.reduce((s: number, v) => (v === null ? s : Math.max(s, decimalsOf(v))), 0) : 0;
  const m = col?.map((v) => (v === null ? 0n : toUnits(v, scale) ?? 0n)) ?? null;

  let after = 0, extra = 0, fanKeys = 0, maxRows = 0, leftDup = 0, unmatchedLeft = 0;
  let mBefore = 0n, mDup = 0n, mUnmatched = 0n;
  const fans: FanKey[] = [];
  const dupRowsMatched: number[][] = [];
  const unmatchedKeys: string[] = [];
  if (m) for (const v of m) mBefore += v;

  for (const [k, lr] of L.byKey) {
    const rr = R.byKey.get(k);
    const nR = rr?.length ?? 0;
    const sum = m ? lr.reduce((s, r) => s + m[r], 0n) : 0n;
    if (!nR) {
      unmatchedLeft += lr.length;
      unmatchedKeys.push(k);
      if (join === 'left') after += lr.length;
      else mUnmatched -= sum;
      continue;
    }
    after += lr.length * nR;
    if (lr.length > 1) leftDup++;
    if (nR > 1) {
      fanKeys++;
      extra += lr.length * (nR - 1);
      maxRows = Math.max(maxRows, nR);
      mDup += sum * BigInt(nR - 1);
      dupRowsMatched.push(rr!);
      fans.push({ key: k.split(SEP), leftRows: lr.length, rightRows: nR, extra: lr.length * (nR - 1) });
    }
  }
  // NULL keys never match: kept by a LEFT JOIN, dropped by an INNER JOIN.
  if (join === 'left') after += L.nullKey;
  else if (m && L.nullKey) {
    const keyIdx = keys.map((k) => left.columns.indexOf(k[0]));
    for (let r = 0; r < left.rows; r++) if (keyIdx.some((i) => left.data[i][r] === null)) mUnmatched -= m[r];
  }

  let rightUnmatchedKeys = 0, rightUnmatchedRows = 0;
  const rightNorm = new Set<string>();
  for (const [k, rr] of R.byKey) if (!L.byKey.has(k)) { rightUnmatchedKeys++; rightUnmatchedRows += rr.length; rightNorm.add(k.split(SEP).map(norm).join(SEP)); }
  const fixable = unmatchedKeys.filter((k) => rightNorm.has(k.split(SEP).map(norm).join(SEP))).length;

  // Judged on keys that actually match: a repeated key with no partner can't add rows to this join.
  const rightUnique = fanKeys === 0;
  const leftUnique = leftDup === 0;
  const relationship: Relationship = leftUnique ? (rightUnique ? '1:1' : '1:N') : rightUnique ? 'N:1' : 'N:M';

  return {
    join,
    rows: { left: left.rows, right: right.rows, after },
    relationship,
    fanOut: { keys: fanKeys, extra, maxRows, top: fans.sort((a, b) => b.extra - a.extra).slice(0, TOP) },
    leftDuplicateKeys: leftDup,
    grain: grainOf(right, dupRowsMatched, keys.map((k) => k[1])),
    unmatched: { leftRows: unmatchedLeft + L.nullKey, leftNullKey: L.nullKey, rightKeys: rightUnmatchedKeys, rightRows: rightUnmatchedRows, fixableByNormalizing: fixable },
    measure: m ? { column: measure!, scale, before: fromUnits(mBefore, scale), after: fromUnits(mBefore + mDup + mUnmatched, scale), fromDuplicates: fromUnits(mDup, scale), fromUnmatched: fromUnits(mUnmatched, scale) } : null,
  };
}

export const RELATIONSHIP: Record<Relationship, { label: string; meaning: string; safe: boolean }> = {
  '1:1': { label: 'One-to-one (1:1)', meaning: 'Each key appears once on each side. The join cannot add rows.', safe: true },
  'N:1': { label: 'Many-to-one (N:1)', meaning: 'Keys repeat on the left but are unique on the right, like orders to customers. The join cannot add rows.', safe: true },
  '1:N': { label: 'One-to-many (1:N)', meaning: 'Keys are unique on the left but repeat on the right, so a left row can come back several times.', safe: false },
  'N:M': { label: 'Many-to-many (N:M)', meaning: 'Keys repeat on both sides, so every left copy pairs with every right copy.', safe: false },
};
