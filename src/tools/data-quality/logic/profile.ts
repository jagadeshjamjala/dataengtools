// Column profiles: counts, types, statistics, patterns. Exact over the rows read (sampling is labelled by the caller). Pure.
import { dateFamily, NULL_TOKENS } from '../../csv-autopsy/logic/values';
import { isNum, parseTs } from '../../mismatch/logic/parse';
import type { Cell, Table } from '../../mismatch/logic/types';

export type Kind = 'integer' | 'decimal' | 'date' | 'timestamp' | 'boolean' | 'text' | 'empty';
export type Numeric = { min: number; max: number; mean: number; median: number; stddev: number; q1: number; q3: number; p5: number; p95: number; histogram: { from: number; to: number; count: number }[] };

export type ColumnProfile = {
  name: string;
  index: number;
  kind: Kind;
  rows: number;
  nulls: number; // empty cells plus null-like tokens (NULL, N/A, …)
  nullForms: Record<string, number>; // '' for empty, else the token
  distinct: number;
  singletons: number; // values that occur once
  top: { value: string; count: number }[];
  kinds: Record<'number' | 'date' | 'boolean' | 'text', number>; // per non-null value
  numeric?: Numeric;
  dates?: { min: string; max: string; formats: Record<string, number> };
  lengths: { min: number; max: number; mean: number };
  patterns: { pattern: string; count: number }[];
  edgeSpaces: number;
};

export const isNullCell = (v: Cell) => v === null || v === '' || NULL_TOKENS.has(v.trim());

/** Value shape: letters → A/a, digits → 9, runs collapsed ("AB-1234" → "A-9"), capped for long text. */
export const shape = (v: string) => (v.length > 40 ? `${v.length} characters` : v.replace(/[A-Z]+/g, 'A').replace(/[a-z]+/g, 'a').replace(/\d+/g, '9'));

const quantile = (sorted: number[], q: number) => {
  if (!sorted.length) return NaN;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  return sorted[lo] + (sorted[Math.min(lo + 1, sorted.length - 1)] - sorted[lo]) * (pos - lo);
};

function numeric(nums: number[]): Numeric {
  const s = Float64Array.from(nums).sort();
  const sorted = Array.from(s);
  const n = sorted.length;
  const mean = sorted.reduce((a, b) => a + b, 0) / n;
  const stddev = Math.sqrt(sorted.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, n - 1));
  const median = quantile(sorted, 0.5);
  const min = sorted[0], max = sorted[n - 1];
  const bins = min === max ? 1 : Math.min(12, Math.max(4, Math.ceil(Math.log2(n) + 1)));
  const width = (max - min) / bins || 1;
  const histogram = Array.from({ length: bins }, (_, i) => ({ from: min + i * width, to: i === bins - 1 ? max : min + (i + 1) * width, count: 0 }));
  for (const x of sorted) histogram[Math.min(bins - 1, Math.floor((x - min) / width))].count++;
  return { min, max, mean, median, stddev, q1: quantile(sorted, 0.25), q3: quantile(sorted, 0.75), p5: quantile(sorted, 0.05), p95: quantile(sorted, 0.95), histogram };
}

export function profileColumn(t: Table, index: number): ColumnProfile {
  const vals = t.data[index];
  const counts = new Map<string, number>();
  const nullForms: Record<string, number> = {};
  const kinds = { number: 0, date: 0, boolean: 0, text: 0 };
  const patterns = new Map<string, number>();
  const formats: Record<string, number> = {};
  const nums: number[] = [];
  let ints = true;
  let dmin: [number, string] | null = null, dmax: [number, string] | null = null, dateOnly = true;
  let nulls = 0, edgeSpaces = 0, lmin = Infinity, lmax = 0, lsum = 0, present = 0;
  for (const v of vals) {
    if (isNullCell(v)) {
      nulls++;
      const k = v === null || v === '' ? '' : v.trim();
      nullForms[k] = (nullForms[k] ?? 0) + 1;
      continue;
    }
    const x = v as string;
    present++;
    counts.set(x, (counts.get(x) ?? 0) + 1);
    lmin = Math.min(lmin, x.length); lmax = Math.max(lmax, x.length); lsum += x.length;
    if (/^[ \t]|[ \t]$/.test(x)) edgeSpaces++;
    const sh = shape(x);
    patterns.set(sh, (patterns.get(sh) ?? 0) + 1);
    if (isNum(x)) {
      kinds.number++;
      nums.push(Number(x));
      if (!/^\s*[+-]?\d+\s*$/.test(x)) ints = false;
    } else if (dateFamily(x)) {
      kinds.date++;
      const fam = dateFamily(x)!.family;
      formats[fam] = (formats[fam] ?? 0) + 1;
      const p = parseTs(x);
      if (p && p.ms.length) {
        if (p.hasTime) dateOnly = false;
        if (!dmin || p.ms[0] < dmin[0]) dmin = [p.ms[0], x.trim()];
        if (!dmax || p.ms[0] > dmax[0]) dmax = [p.ms[0], x.trim()];
      }
    } else if (/^(true|false)$/i.test(x.trim())) kinds.boolean++;
    else kinds.text++;
  }
  let singletons = 0;
  for (const c of counts.values()) if (c === 1) singletons++;
  const dominant = (k: keyof typeof kinds) => present > 0 && kinds[k] / present >= 0.8;
  const kind: Kind = !present ? 'empty' : dominant('number') ? (ints ? 'integer' : 'decimal') : dominant('date') ? (dateOnly ? 'date' : 'timestamp') : dominant('boolean') ? 'boolean' : 'text';
  const top = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([value, count]) => ({ value, count }));
  return {
    name: t.columns[index], index, kind, rows: vals.length, nulls, nullForms, distinct: counts.size, singletons, top, kinds,
    numeric: (kind === 'integer' || kind === 'decimal') && nums.length ? numeric(nums) : undefined,
    dates: dmin && dmax ? { min: dmin[1], max: dmax[1], formats } : undefined,
    lengths: { min: present ? lmin : 0, max: lmax, mean: present ? lsum / present : 0 },
    patterns: [...patterns].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([pattern, count]) => ({ pattern, count })),
    edgeSpaces,
  };
}

export const profileTable = (t: Table) => t.columns.map((_, i) => profileColumn(t, i));
