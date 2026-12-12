// Column-level facts: inferred types, profiles and distribution shifts. Pure.
import { isNum, parseTs, scaleOf } from './parse';
import type { Cell, Pair, Table } from './types';

export type Kind = 'number' | 'date' | 'boolean' | 'text' | 'empty';
export type TypeMismatch = { a: string; b: string; kindA: Kind; kindB: Kind; side: 'A' | 'B'; count: number; of: number; samples: string[] };
export type Side = { nulls: number; rows: number; distinct: number; min?: number; max?: number; mean?: number; sum?: number };
export type ColumnProfile = { a: string; b: string; kind: Kind; measure: boolean; A: Side; B: Side; scale: number; shifts: string[] };

const blank = (v: Cell): v is null => v === null || v.trim() === '';
const BOOL = /^(true|false)$/i;
const fits: Record<Exclude<Kind, 'empty'>, (v: string) => boolean> = {
  number: isNum,
  date: (v) => parseTs(v.trim()) !== null,
  boolean: (v) => BOOL.test(v.trim()),
  text: () => true,
};

/** The narrowest kind every non-blank value fits. */
export function kindOf(vals: Cell[]): Kind {
  const present = vals.filter((v): v is string => !blank(v));
  if (!present.length) return 'empty';
  for (const k of ['number', 'date', 'boolean'] as const) if (present.every(fits[k])) return k;
  return 'text';
}

const SAMPLES = 5;

export function typeMismatches(a: Table, b: Table, mapping: Pair[]): TypeMismatch[] {
  const out: TypeMismatch[] = [];
  for (const [ca, cb] of mapping) {
    const va = a.data[a.columns.indexOf(ca)];
    const vb = b.data[b.columns.indexOf(cb)];
    const [kindA, kindB] = [kindOf(va), kindOf(vb)];
    if (kindA === kindB || kindA === 'empty' || kindB === 'empty') continue;
    // Show the values on one side that don't fit the other side's kind.
    const misfits = (vals: Cell[], k: Kind) => vals.filter((v): v is string => !blank(v) && k !== 'text' && !fits[k as Exclude<Kind, 'empty'>](v));
    let side: 'A' | 'B' = 'B';
    let bad = misfits(vb, kindA);
    let of = vb.filter((v) => !blank(v)).length;
    if (!bad.length) {
      side = 'A';
      bad = misfits(va, kindB);
      of = va.filter((v) => !blank(v)).length;
    }
    out.push({ a: ca, b: cb, kindA, kindB, side, count: bad.length, of, samples: [...new Set(bad)].slice(0, SAMPLES) });
  }
  return out;
}

// "Check this" thresholds: big enough to matter, never called a cause.
const NULL_POINTS = 5; // percentage points
const MEAN_PCT = 5;
const DISTINCT_PCT = 20;

// Numbers that identify rather than measure: summing or averaging them means nothing.
const CODE_NAME = /(^|_|\b)(id|key|code|zip|zipcode|postcode|phone|no|num|number)$/i;
const LEADING_ZERO = /^[+-]?0\d/;
/** A numeric column worth summing and averaging: not named like an identifier, and no values with leading zeros. */
const isMeasure = (name: string, vals: Cell[]) => !CODE_NAME.test(name.replace(/([a-z])([A-Z])/g, '$1_$2')) && !vals.some((v) => v !== null && LEADING_ZERO.test(v.trim()));

function side(vals: Cell[], numeric: boolean): Side {
  const s: Side = { nulls: 0, rows: vals.length, distinct: 0 };
  const seen = new Set<string>();
  let n = 0;
  for (const v of vals) {
    if (blank(v)) { s.nulls++; continue; }
    seen.add(v);
    if (numeric && isNum(v)) {
      const x = Number(v);
      s.sum = (s.sum ?? 0) + x;
      s.min = s.min === undefined || x < s.min ? x : s.min;
      s.max = s.max === undefined || x > s.max ? x : s.max;
      n++;
    }
  }
  s.distinct = seen.size;
  if (numeric && n) s.mean = s.sum! / n;
  return s;
}

const pct = (x: number, of: number) => (of ? (x / of) * 100 : 0);
/** A number with a fixed number of decimals (at most 6) and thousands separators. */
export const formatNumber = (x: number, scale: number) => x.toLocaleString('en-US', { minimumFractionDigits: Math.min(scale, 6), maximumFractionDigits: Math.min(scale, 6) });

export function columnProfiles(a: Table, b: Table, mapping: Pair[]): ColumnProfile[] {
  return mapping.map(([ca, cb]) => {
    const va = a.data[a.columns.indexOf(ca)];
    const vb = b.data[b.columns.indexOf(cb)];
    const kA = kindOf(va);
    const kind = kA === kindOf(vb) ? kA : 'text';
    const numeric = kind === 'number' && isMeasure(ca, va) && isMeasure(cb, vb);
    const scale = numeric ? Math.max(0, ...[...va, ...vb].filter((v): v is string => !blank(v)).slice(0, 1000).map(scaleOf)) : 0;
    const A = side(va, numeric);
    const B = side(vb, numeric);
    const shifts: string[] = [];
    const [na, nb] = [pct(A.nulls, A.rows), pct(B.nulls, B.rows)];
    if (Math.abs(na - nb) >= NULL_POINTS) shifts.push(`NULL or blank: ${na.toFixed(1)}% in A, ${nb.toFixed(1)}% in B.`);
    if (A.mean !== undefined && B.mean !== undefined && A.mean !== 0) {
      const d = ((B.mean - A.mean) / Math.abs(A.mean)) * 100;
      if (Math.abs(d) >= MEAN_PCT) shifts.push(`Average: ${formatNumber(A.mean, scale + 2)} in A, ${formatNumber(B.mean, scale + 2)} in B (${d > 0 ? '+' : '−'}${Math.abs(d).toFixed(1)}%).`);
    }
    if (!numeric && Math.max(A.distinct, B.distinct) >= 10 && Math.abs(A.distinct - B.distinct) / Math.max(A.distinct, B.distinct) * 100 >= DISTINCT_PCT)
      shifts.push(`Distinct values: ${A.distinct.toLocaleString()} in A, ${B.distinct.toLocaleString()} in B.`);
    return { a: ca, b: cb, kind, measure: numeric, A, B, scale, shifts };
  });
}

