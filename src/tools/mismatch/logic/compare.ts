// File Difference Investigator: pure comparison of two text tables. No DOM, no DuckDB.
import { isNum, parseTs, scaleOf } from './parse';
import type { Cell, Pair, Table } from './types';
import { columnProfiles, typeMismatches, type ColumnProfile, type TypeMismatch } from './profile';
import { childTable, itemKey, listColumns, POSITION } from './nested';

export type Sample = { key: string[]; a: Cell; b: Cell };
export type CauseId = 'spaces' | 'null-blank' | 'case' | 'leading-zeros' | 'date-format' | 'time-zone' | 'rounding' | 'truncated' | 'sign-scale';
export type Cause = { id: CauseId; label: string; count: number; confidence: 'likely' | 'possible'; detail: string; fix: string; samples: Sample[]; delta: number };
export type ColumnResult = { a: string; b: string; differing: number; causes: Cause[]; unexplained: { count: number; samples: Sample[]; delta: number } };
/** Where a numeric column's total differs, A minus B. The parts add up to the difference exactly (up to float rounding). */
export type Breakdown = { a: string; b: string; sumA: number; sumB: number; scale: number; parts: { label: string; amount: number }[] };
export type KeyFix = { reason: 'spaces' | 'case' | 'leading-zeros' | 'combined'; count: number; samples: [string[], string[]][] };
export type Report = {
  rows: { a: number; b: number };
  schema: { onlyA: string[]; onlyB: string[] };
  duplicates: { a: { keys: number; rows: number; samples: string[][] }; b: { keys: number; rows: number; samples: string[][] } };
  orphans: { onlyA: number; onlyB: number; samplesA: string[][]; samplesB: string[][]; keyFixes: KeyFix[] };
  matched: number;
  columns: ColumnResult[];
  types: TypeMismatch[];
  profiles: ColumnProfile[];
  totals: Breakdown[];
  /** Columns holding lists of objects, compared item by item. itemKey is a field name, or '#' for list position. */
  nested: { a: string; b: string; itemKey: string; report: Report }[];
};

const SAMPLES = 5;
const SEP = '\u0001';
const NULL_KEY = '\u0000';
const enc = (vals: Cell[]) => vals.map((v) => v ?? NULL_KEY).join(SEP);
const dec = (k: string) => k.split(SEP).map((v) => (v === NULL_KEY ? '∅' : v));

export const LABEL: Record<CauseId, string> = {
  spaces: 'Leading or trailing spaces',
  'null-blank': 'NULL vs blank',
  case: 'Upper/lower case',
  'leading-zeros': 'Leading zeros',
  'date-format': 'Date format',
  'time-zone': 'Time zone shift',
  rounding: 'Rounding',
  truncated: 'Truncated text',
  'sign-scale': 'Sign or scale',
};
const FIX: Record<CauseId, string> = {
  spaces: 'TRIM() both sides, or trim on load.',
  'null-blank': "Decide one convention: NULLIF(TRIM(x), '') on the side that stores blanks or 'NULL' text.",
  case: 'UPPER() or LOWER() both sides, or a case-insensitive collation.',
  'leading-zeros': 'Load the column as text on both sides, or LPAD the numeric side to a fixed width.',
  'date-format': 'Parse both sides to DATE/TIMESTAMP before comparing, with an explicit format.',
  'time-zone': 'Convert both sides to UTC (or one named zone) before comparing.',
  rounding: 'Compare at the same scale: ROUND both sides to the coarser number of decimals.',
  truncated: 'Widen the target column, or the first SELECT of a UNION, to the source length.',
  'sign-scale': 'Check units and sign conventions (cents vs dollars, percent vs fraction, debit vs credit).',
};

type Diff = { key: string; a: Cell; b: Cell };

/**
 * Key suggestions: columns unique and non-null on both sides first. If none, nearly unique ones (>= 90% distinct,
 * no NULLs), since a real key with a few duplicates is exactly what this tool should then report.
 */
export function suggestKeys(a: Table, b: Table, mapping: Pair[]): string[] {
  const ratio = (t: Table, col: string) => {
    const vals = t.data[t.columns.indexOf(col)];
    return !vals || !t.rows || vals.includes(null) ? 0 : new Set(vals).size / t.rows;
  };
  const hint = (c: string) => (/(^|_)(id|key)$/i.test(c) ? 0 : /id|key|code/i.test(c) ? 1 : 2);
  const scored = mapping.map(([ca, cb]) => ({ c: ca, r: Math.min(ratio(a, ca), ratio(b, cb)) }));
  const unique = scored.filter((x) => x.r === 1);
  const pool = unique.length ? unique : scored.filter((x) => x.r >= 0.9);
  return pool.sort((x, y) => hint(x.c) - hint(y.c) || y.r - x.r).map((x) => x.c);
}

/** Pair columns by name, ignoring case and surrounding spaces. */
export function suggestMapping(a: Table, b: Table): Pair[] {
  const byName = new Map(b.columns.map((c) => [c.trim().toLowerCase(), c]));
  return a.columns.flatMap((c) => {
    const m = byName.get(c.trim().toLowerCase());
    return m === undefined ? [] : [[c, m] as Pair];
  });
}

function indexKeys(t: Table, cols: string[]) {
  const idx = cols.map((c) => t.columns.indexOf(c));
  const rowsByKey = new Map<string, number[]>();
  for (let r = 0; r < t.rows; r++) {
    const k = enc(idx.map((i) => t.data[i][r]));
    const list = rowsByKey.get(k);
    if (list) list.push(r);
    else rowsByKey.set(k, [r]);
  }
  return rowsByKey;
}

const NORMALIZERS: [KeyFix['reason'], (v: string) => string][] = [
  ['spaces', (v) => v.trim()],
  ['case', (v) => v.toUpperCase()],
  ['leading-zeros', (v) => (/^\d+$/.test(v) ? v.replace(/^0+(?=\d)/, '') : v)],
  ['combined', (v) => { const t = v.trim().toUpperCase(); return /^\d+$/.test(t) ? t.replace(/^0+(?=\d)/, '') : t; }],
];

export function compare(a: Table, b: Table, keys: Pair[], mapping: Pair[], depth = 0): Report {
  const mappedA = new Set(mapping.map((p) => p[0]));
  const mappedB = new Set(mapping.map((p) => p[1]));
  const schema = { onlyA: a.columns.filter((c) => !mappedA.has(c)), onlyB: b.columns.filter((c) => !mappedB.has(c)) };

  const ka = indexKeys(a, keys.map((k) => k[0]));
  const kb = indexKeys(b, keys.map((k) => k[1]));
  const dupInfo = (m: Map<string, number[]>) => {
    let n = 0, rows = 0;
    const samples: string[][] = [];
    for (const [k, list] of m) if (list.length > 1) { n++; rows += list.length; if (samples.length < SAMPLES) samples.push(dec(k)); }
    return { keys: n, rows, samples };
  };
  const duplicates = { a: dupInfo(ka), b: dupInfo(kb) };

  // Keys on one side only; then see whether a normalization makes them meet.
  const onlyA = [...ka.keys()].filter((k) => !kb.has(k));
  const onlyB = new Set([...kb.keys()].filter((k) => !ka.has(k)));
  const keyFixes: KeyFix[] = [];
  let remainingA = onlyA;
  for (const [reason, norm] of NORMALIZERS) {
    const nb = new Map<string, string>();
    for (const k of onlyB) nb.set(k.split(SEP).map((v) => (v === NULL_KEY ? v : norm(v))).join(SEP), k);
    const fix: KeyFix = { reason, count: 0, samples: [] };
    remainingA = remainingA.filter((k) => {
      const hit = nb.get(k.split(SEP).map((v) => (v === NULL_KEY ? v : norm(v))).join(SEP));
      if (hit === undefined || !onlyB.has(hit)) return true;
      onlyB.delete(hit);
      fix.count++;
      if (fix.samples.length < SAMPLES) fix.samples.push([dec(k), dec(hit)]);
      return false;
    });
    if (fix.count) keyFixes.push(fix);
  }
  const orphans = {
    onlyA: remainingA.length, onlyB: onlyB.size,
    samplesA: remainingA.slice(0, SAMPLES).map(dec), samplesB: [...onlyB].slice(0, SAMPLES).map(dec), keyFixes,
  };

  // Keys on both sides, each exactly once on each side.
  const pairs: [string, number, number][] = [];
  for (const [k, ra] of ka) {
    const rb = kb.get(k);
    if (rb && ra.length === 1 && rb.length === 1) pairs.push([k, ra[0], rb[0]]);
  }

  const keyCols = new Set(keys.map((k) => k[0]));
  // Lists of objects are compared item by item below instead of as one block of text (two levels deep at most).
  const lists = depth < 2 ? listColumns(a, b, mapping, keyCols) : [];
  const listCols = new Set(lists.map((l) => l[0]));
  const columns: ColumnResult[] = [];
  for (const [ca, cb] of mapping) {
    if (keyCols.has(ca) || listCols.has(ca)) continue;
    const va = a.data[a.columns.indexOf(ca)];
    const vb = b.data[b.columns.indexOf(cb)];
    const diffs: Diff[] = [];
    for (const [k, ra, rb] of pairs) if (va[ra] !== vb[rb]) diffs.push({ key: k, a: va[ra], b: vb[rb] });
    if (diffs.length) columns.push(explain(ca, cb, diffs, maxLen(va), maxLen(vb)));
  }
  columns.sort((x, y) => y.differing - x.differing);

  const profiles = columnProfiles(a, b, mapping);
  const totals: Breakdown[] = [];
  for (const p of profiles) {
    if (!p.measure || keyCols.has(p.a)) continue;
    const va = a.data[a.columns.indexOf(p.a)];
    const vb = b.data[b.columns.indexOf(p.b)];
    const sumRows = (vals: Cell[], rows: number[] | undefined) => (rows ?? []).reduce((t, r) => t + num(vals[r]), 0);
    let onlyInA = 0, onlyInB = 0, dup = 0;
    for (const [k, ra] of ka) {
      const rb = kb.get(k);
      if (!rb) onlyInA += sumRows(va, ra);
      else if (ra.length > 1 || rb.length > 1) dup += sumRows(va, ra) - sumRows(vb, rb);
    }
    for (const [k, rb] of kb) if (!ka.has(k)) onlyInB += sumRows(vb, rb);
    const col = columns.find((c) => c.a === p.a);
    const parts = [
      { label: 'Keys only in A', amount: onlyInA },
      { label: 'Keys only in B', amount: -onlyInB },
      { label: 'Duplicate keys', amount: dup },
      ...(col?.causes.map((c) => ({ label: c.label, amount: c.delta })) ?? []),
      { label: 'Unexplained value differences', amount: col?.unexplained.delta ?? 0 },
    ];
    const sumA = p.A.sum ?? 0;
    const sumB = p.B.sum ?? 0;
    if (Math.abs(sumA - sumB) >= 0.5 * 10 ** -p.scale) totals.push({ a: p.a, b: p.b, sumA, sumB, scale: p.scale, parts: parts.filter((x) => Math.abs(x.amount) >= 0.5 * 10 ** -p.scale) });
  }

  const nested = lists.map(([ca, cb]) => {
    // Child key columns use A's key names on both sides, so they pair up.
    const renameB = (t: Table): Table => ({ ...t, columns: t.columns.map((c) => keys.find((k) => k[1] === c)?.[0] ?? c) });
    const childA = childTable(a, ca, keys.map((k) => k[0]), `${a.name} › ${ca}`);
    const childB = renameB(childTable(b, cb, keys.map((k) => k[1]), `${b.name} › ${cb}`));
    const ik = itemKey(childA, childB, keys.map((k) => k[0]));
    // Items matched by a field: their list position is not data, so leave it out entirely.
    const dropPos = (t: Table): Table => (ik === POSITION ? t : { ...t, columns: t.columns.filter((c) => c !== POSITION), data: t.data.filter((_, i) => t.columns[i] !== POSITION) });
    const [x, y] = [dropPos(childA), dropPos(childB)];
    const childKeys: Pair[] = [...keys.map((k) => [k[0], k[0]] as Pair), [ik, ik]];
    return { a: ca, b: cb, itemKey: ik, report: compare(x, y, childKeys, suggestMapping(x, y), depth + 1) };
  });

  const types = typeMismatches(a, b, mapping.filter(([c]) => !listCols.has(c)));
  return { rows: { a: a.rows, b: b.rows }, schema, duplicates, orphans, matched: pairs.length, columns, types, profiles, totals, nested };
}

const num = (v: Cell) => (v !== null && isNum(v) ? Number(v) : 0);
const deltaOf = (ds: Diff[]) => ds.reduce((t, d) => t + num(d.a) - num(d.b), 0);
const maxLen = (vals: Cell[]) => vals.reduce((m, v) => (v !== null && v.length > m ? v.length : m), 0);
const nullish = (v: Cell) => v === null || v.trim() === '' || v.trim().toUpperCase() === 'NULL';

function explain(ca: string, cb: string, diffs: Diff[], maxA: number, maxB: number): ColumnResult {
  const claimed = new Map<CauseId, { diffs: Diff[]; possible: number; detail?: string }>();
  const claim = (id: CauseId, d: Diff, possible = false) => {
    const c = claimed.get(id) ?? { diffs: [], possible: 0 };
    c.diffs.push(d);
    if (possible) c.possible++;
    claimed.set(id, c);
  };

  // 1-5: per pair, first test that makes the pair equal claims it.
  let rest: Diff[] = [];
  for (const d of diffs) {
    const { a, b } = d;
    if (a !== null && b !== null && a.trim() === b.trim()) claim('spaces', d);
    else if ((a === null || b === null) && nullish(a) && nullish(b)) claim('null-blank', d);
    else if (a !== null && b !== null && nullish(a) && nullish(b)) claim('null-blank', d);
    else if (a !== null && b !== null && a.toLowerCase() === b.toLowerCase()) claim('case', d);
    else if (a !== null && b !== null && /^\d+$/.test(a) && /^\d+$/.test(b) && a.replace(/^0+(?=\d)/, '') === b.replace(/^0+(?=\d)/, '')) claim('leading-zeros', d);
    else {
      const pa = a === null ? null : parseTs(a);
      const pb = b === null ? null : parseTs(b);
      const same = pa && pb && pa.ms.some((x) => pb.ms.includes(x));
      if (same) claim('date-format', d, pa.ms.length > 1 || pb.ms.length > 1);
      else rest.push(d);
    }
  }

  // 6: one constant offset (multiple of 15 min) on >= 80% of differing timestamps; two offsets 1h apart = DST.
  const ts = rest.flatMap((d) => {
    const pa = d.a === null ? null : parseTs(d.a);
    const pb = d.b === null ? null : parseTs(d.b);
    return pa && pb && pa.hasTime && pb.hasTime && pa.ms.length === 1 && pb.ms.length === 1 ? [{ d, min: (pb.ms[0] - pa.ms[0]) / 60000 }] : [];
  });
  if (ts.length) {
    const counts = new Map<number, number>();
    for (const t of ts) if (t.min !== 0 && t.min % 15 === 0) counts.set(t.min, (counts.get(t.min) ?? 0) + 1);
    const ranked = [...counts].sort((x, y) => y[1] - x[1]);
    let offsets: number[] = [];
    if (ranked[0] && ranked[0][1] / ts.length >= 0.8) offsets = [ranked[0][0]];
    else if (ranked[1] && Math.abs(ranked[0][0] - ranked[1][0]) === 60 && (ranked[0][1] + ranked[1][1]) / ts.length >= 0.8) offsets = [ranked[0][0], ranked[1][0]];
    if (offsets.length) {
      const hit = new Set(ts.filter((t) => offsets.includes(t.min)).map((t) => t.d));
      hit.forEach((d) => claim('time-zone', d));
      rest = rest.filter((d) => !hit.has(d));
      const h = (m: number) => `${m > 0 ? '+' : '−'}${Math.abs(m) / 60}h`;
      claimed.get('time-zone')!.detail =
        offsets.length === 1
          ? `B is exactly ${h(offsets[0])} from A on every one of these: likely one side is UTC and the other a local time.`
          : `B is ${h(offsets[0])} or ${h(offsets[1])} from A: one hour apart, which looks like daylight saving on one side only.`;
    }
  }

  // 7-8: per pair.
  const rest2: Diff[] = [];
  for (const d of rest) {
    const { a, b } = d;
    if (a !== null && b !== null && isNum(a) && isNum(b) && scaleOf(a) !== scaleOf(b)) {
      const s = Math.min(scaleOf(a), scaleOf(b));
      if (Math.abs(Number(a) - Number(b)) <= 0.5 * 10 ** -s + 1e-9 * Math.max(1, Math.abs(Number(a)))) { claim('rounding', d); continue; }
    }
    if (a !== null && b !== null && a !== b && !(isNum(a) && isNum(b))) {
      const [short, long, max] = a.length < b.length ? [a, b, maxA] : [b, a, maxB];
      if (long.startsWith(short) && short.length === max) { claim('truncated', d); continue; }
    }
    rest2.push(d);
  }

  // 9: a constant factor of -1, 100 or 1000 (either way) on >= 80% of the remaining numeric pairs.
  rest = rest2;
  const nums = rest.filter((d) => d.a !== null && d.b !== null && isNum(d.a) && isNum(d.b) && Number(d.a) !== 0);
  if (nums.length) {
    const factors = [-1, 100, 1000, 0.01, 0.001];
    const fit = (d: Diff, f: number) => Math.abs(Number(d.b) - Number(d.a) * f) <= 1e-9 * Math.max(1, Math.abs(Number(d.b)));
    const best = factors.map((f) => [f, nums.filter((d) => fit(d, f)).length] as const).sort((x, y) => y[1] - x[1])[0];
    if (best[1] / nums.length >= 0.8) {
      const hit = new Set(nums.filter((d) => fit(d, best[0])));
      hit.forEach((d) => claim('sign-scale', d));
      rest = rest.filter((d) => !hit.has(d));
      claimed.get('sign-scale')!.detail = best[0] === -1 ? 'B is A with the sign flipped.' : `B is A × ${best[0]}.`;
    }
  }

  const order: CauseId[] = ['spaces', 'null-blank', 'case', 'leading-zeros', 'date-format', 'time-zone', 'rounding', 'truncated', 'sign-scale'];
  const causes: Cause[] = order.flatMap((id) => {
    const c = claimed.get(id);
    if (!c) return [];
    const allPossible = c.possible === c.diffs.length;
    return [{
      id, label: LABEL[id], count: c.diffs.length,
      confidence: allPossible ? 'possible' : 'likely',
      detail: c.detail ?? (id === 'date-format' && c.possible ? `${c.possible} of these depend on reading day/month the right way round, so they are only possible.` : defaultDetail(id, maxA, maxB)),
      fix: FIX[id],
      samples: c.diffs.slice(0, SAMPLES).map(toSample),
      delta: deltaOf(c.diffs),
    }];
  });
  return { a: ca, b: cb, differing: diffs.length, causes, unexplained: { count: rest.length, samples: rest.slice(0, SAMPLES).map(toSample), delta: deltaOf(rest) } };
}

const toSample = (d: Diff): Sample => ({ key: dec(d.key), a: d.a, b: d.b });

function defaultDetail(id: CauseId, maxA: number, maxB: number): string {
  switch (id) {
    case 'spaces': return 'Equal after trimming spaces.';
    case 'null-blank': return "One side is NULL, the other is empty or the text 'NULL'.";
    case 'case': return 'Equal ignoring upper/lower case.';
    case 'leading-zeros': return 'Both are digits only, and equal once leading zeros are dropped.';
    case 'date-format': return 'Same date and time, written differently.';
    case 'rounding': return 'Equal at the coarser side\'s number of decimals.';
    case 'truncated': return `One is a prefix of the other, cut at that side's longest value (A: ${maxA}, B: ${maxB} characters).`;
    default: return '';
  }
}

/** One sentence per column, e.g. "430 rows differ in updated_at. 412 (96%) are ..., 18 unexplained." */
export function summarize(c: ColumnResult): string {
  const pct = (n: number) => `${Math.round((n / c.differing) * 100)}%`;
  const parts = c.causes.map((x) => `${x.count} (${pct(x.count)}) ${x.confidence === 'possible' ? 'possibly ' : ''}${x.label.toLowerCase()}`);
  const name = c.a === c.b ? c.a : `${c.a} / ${c.b}`;
  return `${c.differing} ${c.differing > 1 ? 'rows differ' : 'row differs'} in ${name}.${parts.length ? ` ${parts.join(', ')}.` : ''} ${c.unexplained.count} unexplained.`;
}

/** One sentence on where a total differs, naming the largest share. */
export function summarizeTotal(t: Breakdown): string {
  const f = (x: number) => x.toLocaleString('en-US', { minimumFractionDigits: Math.min(t.scale, 6), maximumFractionDigits: Math.min(t.scale, 6) });
  const gross = t.parts.reduce((s, p) => s + Math.abs(p.amount), 0);
  const top = [...t.parts].sort((x, y) => Math.abs(y.amount) - Math.abs(x.amount))[0];
  const name = t.a === t.b ? t.a : `${t.a} / ${t.b}`;
  const head = `Total ${name}: ${f(t.sumA)} in A, ${f(t.sumB)} in B (A − B = ${f(t.sumA - t.sumB)}).`;
  return top && gross ? `${head} The largest share (${Math.round((Math.abs(top.amount) / gross) * 100)}%) comes from ${top.label[0].toLowerCase() + top.label.slice(1)}.` : head;
}
