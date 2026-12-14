// Checks that need a second file: DQ-019 / DQ-020 against a baseline, DQ-016 against related files. Pure.
import { isNum } from '../../mismatch/logic/parse';
import type { Table } from '../../mismatch/logic/types';
import { RULES, type Finding } from './checks';
import { isNullCell, type ColumnProfile } from './profile';

export type CompareOptions = { countChange: number; psi: number; nullShift: number };
export const DEFAULT_COMPARE: CompareOptions = { countChange: 0.2, psi: 0.25, nullShift: 0.1 };

const fmt = (n: number) => n.toLocaleString('en-US');
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const meta = (id: string) => RULES.find((r) => r.id === id)!;
const finding = (id: string, f: Pick<Finding, 'columns' | 'count' | 'detail' | 'why'> & Partial<Finding>): Finding => {
  const m = meta(id);
  return { rule: id, title: m.title, dimension: m.dimension, severity: m.severity, status: 'suspected', fix: m.fix, examples: [], rows: [], ...f };
};

/** Population stability index over shared bins; 0 = same shape. Empty bins get a small floor so the log stays finite. */
export function psi(base: number[], cur: number[]): number {
  const nb = base.reduce((a, b) => a + b, 0), nc = cur.reduce((a, b) => a + b, 0);
  if (!nb || !nc) return 0;
  let s = 0;
  for (let i = 0; i < base.length; i++) {
    const p = Math.max(base[i] / nb, 1e-4), q = Math.max(cur[i] / nc, 1e-4);
    s += (q - p) * Math.log(q / p);
  }
  return s;
}

function numericBins(base: number[], cur: number[]): [number[], number[]] {
  const sorted = Float64Array.from(base).sort();
  const edges = [...new Set(Array.from({ length: 9 }, (_, i) => sorted[Math.floor(((i + 1) * sorted.length) / 10)]))]; // baseline deciles
  const bin = (x: number) => { let i = 0; while (i < edges.length && x >= edges[i]) i++; return i; };
  const count = (xs: number[]) => { const c = new Array(edges.length + 1).fill(0); for (const x of xs) c[bin(x)]++; return c; };
  return [count(base), count(cur)];
}

const values = (t: Table, i: number) => t.data[i].filter((v) => !isNullCell(v)) as string[];

export function compareBaseline(cur: Table, curP: ColumnProfile[], base: Table, baseP: ColumnProfile[], o: CompareOptions): Finding[] {
  const out: Finding[] = [];
  const change = (cur.rows - base.rows) / Math.max(1, base.rows);
  const countWhy = `Rows went from ${fmt(base.rows)} in the baseline to ${fmt(cur.rows)} (${change >= 0 ? '+' : ''}${pct(change)}). A load that stopped early, ran twice or lost a partition often shows up here first; a real change in the business does too.`;
  if (Math.abs(change) > o.countChange) out.push(finding('DQ-020', { columns: [], count: Math.abs(cur.rows - base.rows), detail: `${fmt(base.rows)} → ${fmt(cur.rows)} rows (${change >= 0 ? '+' : ''}${pct(change)}; threshold \u00B1${pct(o.countChange)}).`, why: countWhy }));

  for (const p of curP) {
    const b = baseP.find((x) => x.name.toLowerCase() === p.name.toLowerCase());
    if (!b || p.kind === 'empty') continue;
    if (/(^|_)(id|key|uuid|guid|no|num|number)$|Id$/.test(p.name) && b.distinct === b.rows - b.nulls) continue; // identifiers: every load has new ones
    const parts: string[] = [];
    const nb = b.nulls / Math.max(1, b.rows), nc = p.nulls / Math.max(1, p.rows);
    if (Math.abs(nc - nb) >= o.nullShift) parts.push(`empty values ${pct(nb)} → ${pct(nc)}`);
    let index: number | null = null;
    if (p.numeric && b.numeric) {
      const bv = values(base, b.index).filter(isNum).map(Number), cv = values(cur, p.index).filter(isNum).map(Number);
      if (bv.length >= 20 && cv.length >= 20) index = psi(...numericBins(bv, cv));
      if (index !== null && index >= o.psi) parts.push(`median ${Number(b.numeric.median.toPrecision(6))} → ${Number(p.numeric.median.toPrecision(6))}`);
    } else if (p.kind === 'text' && b.distinct <= 50 && b.distinct > 0) {
      const bc = new Map<string, number>(), cc = new Map<string, number>();
      for (const v of values(base, b.index)) bc.set(v, (bc.get(v) ?? 0) + 1);
      for (const v of values(cur, p.index)) cc.set(v, (cc.get(v) ?? 0) + 1);
      const keys = [...new Set([...bc.keys(), ...cc.keys()])];
      if (b.rows - b.nulls >= 20 && p.rows - p.nulls >= 20) index = psi(keys.map((k) => bc.get(k) ?? 0), keys.map((k) => cc.get(k) ?? 0));
      const fresh = keys.filter((k) => !bc.has(k)).length, gone = keys.filter((k) => !cc.has(k)).length;
      if (fresh) parts.push(`${fresh} categor${fresh === 1 ? 'y' : 'ies'} not in the baseline`);
      if (gone) parts.push(`${gone} baseline categor${gone === 1 ? 'y' : 'ies'} missing`);
    }
    if (index !== null && index >= o.psi) parts.unshift(`PSI ${index.toFixed(2)} (threshold ${o.psi})`);
    if (!parts.length) continue;
    out.push(finding('DQ-019', {
      columns: [p.name], count: 0, detail: `${p.name}: ${parts.join('; ')}.`,
      why: 'The column looks different from the baseline. PSI (population stability index) compares the share of values per bin (numbers: baseline deciles; text: categories); above 0.25 is usually read as a large shift. A shift is not an error: check whether the source, a filter or the business changed.',
    }));
  }
  return out;
}

/** Same-named ID-like columns where the related file's column is unique: a likely foreign key. */
export function suggestRelations(t: Table, related: Table[]): { column: string; file: string; relatedColumn: string }[] {
  const out: { column: string; file: string; relatedColumn: string }[] = [];
  for (const r of related) {
    for (const [j, rc] of r.columns.entries()) {
      if (!/(id|key|code)$/i.test(rc)) continue;
      const c = t.columns.find((x) => x.toLowerCase() === rc.toLowerCase());
      if (!c) continue;
      const vals = values(r, j);
      if (vals.length && new Set(vals).size === vals.length) out.push({ column: c, file: r.name, relatedColumn: rc });
    }
  }
  return out;
}

export function orphans(t: Table, related: Table[]): Finding[] {
  return suggestRelations(t, related).flatMap(({ column, file, relatedColumn }) => {
    const r = related.find((x) => x.name === file)!;
    const keys = new Set(values(r, r.columns.indexOf(relatedColumn)));
    const rows: number[] = [], examples: string[] = [];
    let count = 0;
    t.data[t.columns.indexOf(column)].forEach((v, i) => {
      if (isNullCell(v) || keys.has(v as string)) return;
      count++;
      if (rows.length < 20) rows.push(i + 1);
      if (examples.length < 5 && !examples.includes(v as string)) examples.push(v as string);
    });
    if (!count) return [];
    return [finding('DQ-016', {
      columns: [column], count, rows, examples, status: 'confirmed',
      detail: `${column}: ${fmt(count)} value(s) not found in ${file}.${relatedColumn}.`,
      why: `${relatedColumn} is unique in ${file}, so it looks like the key ${column} points at. These rows point at nothing: an INNER JOIN drops them, a LEFT JOIN gives them empty columns. Often the related extract is older or filtered.`,
      fix: 'Check whether the related file is complete and from the same time. If the keys should exist, find where they were deleted or never loaded.',
    })];
  });
}
