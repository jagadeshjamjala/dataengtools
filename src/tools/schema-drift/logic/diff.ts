// Baseline vs incoming: what changed, how risky it is, and who breaks. Pure.
// "Old reader / new data": consumers built for the baseline reading incoming-shaped data.
// "New reader / old data": the incoming schema holding or reading data written under the baseline.
import { tokenize } from '../../migration-landmines/logic/tokenize';
import { isNum, parseTs } from '../../mismatch/logic/parse';
import { isNullish } from '../../csv-autopsy/logic/values';
import type { Cell } from '../../mismatch/logic/types';
import { typeText, walk, type Field, type Schema } from './model';

export type Risk = 'high' | 'medium' | 'low' | 'depends';
export type Compat = 'ok' | 'check' | 'breaks';
export type Status = 'structural' | 'potential' | 'unknown';

export type Check = // what a validation query or a data check must look for
  | { kind: 'int-range'; bits: number }
  | { kind: 'decimal-digits'; precision: number; scale: number }
  | { kind: 'scale'; scale: number }
  | { kind: 'length'; length: number }
  | { kind: 'not-null' }
  | { kind: 'whole-number' }
  | { kind: 'castable'; to: 'integer' | 'decimal' | 'date' | 'timestamp' | 'boolean' }
  | { kind: 'no-time' }
  | { kind: 'duplicates'; columns: string[] };

export type Change = {
  path: string; // '(table)' for table-level changes
  what: string;
  risk: Risk;
  status: Status;
  before?: string;
  after?: string;
  why: string;
  oldReadsNew: Compat;
  newReadsOld: Compat;
  check?: Check; // run against data under the baseline (validation SQL), or against provided data
  column?: string; // the column the check runs on (baseline name)
  rename?: { from: string; to: string; score: number; reasons: string[] };
  usedIn?: number[]; // lines in the user's SQL that mention the column
};

export type DataCheck = { path: string; what: string; count: number; rows: number[]; checked: number };

export type Diff = {
  changes: Change[];
  dataChecks: DataCheck[];
  dataSide?: 'baseline' | 'incoming'; // which side was data (its values were checked against the other)
  unchanged: number;
  mapping: 'name' | 'position';
};

export type DiffOptions = { mapping: 'name' | 'position'; sql?: string };

const RISK_ORDER: Risk[] = ['high', 'medium', 'depends', 'low'];
const isData = (s: Schema) => s.format === 'csv-data' || s.format === 'json-data';
const INT_DIGITS: Record<number, number> = { 8: 3, 16: 5, 24: 8, 32: 10, 64: 19 };

/** Fields to compare: leaves and containers, minus array elements' own entry when one side is flat data. */
function flat(s: Schema, other: Schema): Field[] {
  const all = walk(s.fields);
  return isData(other) ? all.filter((f) => f.family !== 'struct' && !f.path.includes('[]')) : all;
}

export function diffSchemas(base: Schema, inc: Schema, o: DiffOptions = { mapping: 'name' }): Diff {
  const changes: Change[] = [];
  const A = flat(base, inc);
  const B = flat(inc, base);
  const key = (p: string) => p.toLowerCase();
  const bByKey = new Map(B.map((f) => [key(f.path), f]));
  const aByKey = new Map(A.map((f) => [key(f.path), f]));
  const removed = A.filter((f) => !bByKey.has(key(f.path)));
  const added = B.filter((f) => !aByKey.has(key(f.path)));
  const partial = isData(base) || isData(inc); // inferred types have no width or contract: compare families only
  const oneData = isData(base) !== isData(inc); // then the values are checked against the declared side instead
  let unchanged = 0;

  for (const a of A) {
    const b = bByKey.get(key(a.path));
    if (!b) continue;
    const before = changes.length;
    compare(a, b, partial, oneData, changes);
    if (changes.length === before) unchanged++;
  }

  // Probable renames: never assumed. The removed and added fields are still reported; the pair is a hint.
  const renames = pairRenames(removed, added, base, inc);
  for (const f of removed) {
    const r = renames.find((x) => x.from === f);
    changes.push({
      path: f.path, what: r ? 'Removed (possible rename)' : 'Removed', risk: 'high', status: 'potential', before: typeText(f),
      why: r
        ? `Gone from the incoming schema. It may be a rename to ${r.to.path} (${r.reasons.join(', ')}), but that is not confirmed: check with whoever changed it.`
        : 'Readers and queries that select it will fail or get nulls.',
      oldReadsNew: 'breaks', newReadsOld: 'ok',
      rename: r ? { from: f.path, to: r.to.path, score: r.score, reasons: r.reasons } : undefined,
    });
  }
  for (const f of added) {
    const r = renames.find((x) => x.to === f);
    const required = f.nullable === false && f.defaultValue === undefined;
    changes.push({
      path: f.path, what: r ? 'Added (possible rename)' : required ? 'Added, required, no default' : 'Added', after: typeText(f),
      risk: r || required ? 'high' : 'low', status: r || required ? 'potential' : 'structural',
      why: required
        ? 'Rows written under the old schema have no value for it, and it is NOT NULL with no default: loading or migrating them fails.'
        : r ? `May be the new name of ${r.from.path}; see that entry.` : 'Readers that select columns by name ignore it; old rows read as null.',
      oldReadsNew: o.mapping === 'position' && f.position < (inc.fields.length - 1) && !f.path.includes('.') ? 'breaks' : 'ok',
      newReadsOld: required ? 'breaks' : 'ok',
      rename: r ? { from: r.from.path, to: f.path, score: r.score, reasons: r.reasons } : undefined,
    });
  }

  // Order of the top-level columns both sides share.
  const shared = base.fields.filter((f) => inc.fields.some((g) => key(g.path) === key(f.path)));
  const incOrder = inc.fields.filter((g) => shared.some((f) => key(f.path) === key(g.path)));
  if (shared.map((f) => key(f.path)).join() !== incOrder.map((f) => key(f.path)).join()) {
    const pos = o.mapping === 'position';
    changes.push({
      path: '(table)', what: 'Columns reordered', risk: pos ? 'high' : 'depends', status: 'structural',
      before: shared.map((f) => f.name).join(', '), after: incOrder.map((f) => f.name).join(', '),
      why: 'Harmless for readers that match columns by name. Readers that go by position (CSV without a header, INSERT without a column list, SELECT * into a fixed layout) put values in the wrong columns.',
      oldReadsNew: pos ? 'breaks' : 'ok', newReadsOld: pos ? 'breaks' : 'ok',
    });
  }

  if (!partial) tableKeys(base, inc, changes);
  if (o.sql) usages(o.sql, changes);

  changes.sort((x, y) => RISK_ORDER.indexOf(x.risk) - RISK_ORDER.indexOf(y.risk));
  const dataSide = isData(base) && !isData(inc) ? 'baseline' : isData(inc) && !isData(base) ? 'incoming' : undefined;
  const dataChecks = dataSide ? checkData(dataSide === 'baseline' ? base : inc, dataSide === 'baseline' ? inc : base) : [];
  return { changes, dataChecks, dataSide, unchanged, mapping: o.mapping };
}

function push(out: Change[], a: Field, c: Omit<Change, 'path' | 'before' | 'after' | 'column' | 'status'> & { status?: Status; before?: string; after?: string }) {
  out.push({ path: a.path, before: c.before ?? typeText(a), after: c.after, column: a.path.includes('.') || a.path.includes('[]') ? undefined : a.name, status: 'potential', ...c });
}

function compare(a: Field, b: Field, partial: boolean, oneData: boolean, out: Change[]) {
  const ta = typeText(a), tb = typeText(b);
  if (a.name !== b.name && a.name.toLowerCase() === b.name.toLowerCase()) {
    push(out, a, { what: 'Name case changed', risk: 'depends', status: 'structural', before: a.name, after: b.name, why: 'Same column to case-insensitive systems (most warehouses, Spark). Case-sensitive readers (quoted identifiers, JSON keys, pandas) see a different column.', oldReadsNew: 'check', newReadsOld: 'check' });
  }
  if (a.family === 'unknown' || b.family === 'unknown') {
    if (a.originalType !== b.originalType && !partial) push(out, a, { what: 'Type not recognized', risk: 'depends', status: 'unknown', after: tb, before: a.originalType, why: `Compatibility unknown: ${a.family === 'unknown' ? a.originalType : b.originalType} is not a type this tool knows. Check it by hand.`, oldReadsNew: 'check', newReadsOld: 'check' });
  } else if (a.family !== b.family && !oneData) {
    familyChange(a, b, out);
  } else if (!partial) {
    widthChange(a, b, out);
  }
  if (a.family === 'timestamp' && b.family === 'timestamp' && a.tz !== undefined && b.tz !== undefined && a.tz !== b.tz) {
    push(out, a, { what: b.tz ? 'Time zone added to timestamp' : 'Time zone removed from timestamp', risk: 'high', after: tb, why: 'Converting between zoned and unzoned timestamps uses a session or UTC offset: values can shift by hours, and the same instant can show different wall-clock times to different readers.', oldReadsNew: 'check', newReadsOld: 'check' });
  }
  if (a.nullable !== 'unknown' && b.nullable !== 'unknown' && a.nullable !== b.nullable && !partial) {
    if (b.nullable === false) push(out, a, { what: 'Nullable → NOT NULL', risk: 'high', after: tb + ' NOT NULL', why: 'Rows written under the old schema may hold nulls: loading or migrating them fails.', oldReadsNew: 'ok', newReadsOld: 'check', check: { kind: 'not-null' } });
    else push(out, a, { what: 'NOT NULL → nullable', risk: 'medium', status: 'structural', after: tb + ' (nullable)', why: 'New data may now contain nulls. Old readers and code that assumed a value (joins, sums, non-null Python types) need to handle them.', oldReadsNew: 'check', newReadsOld: 'ok' });
  }
  if ((a.defaultValue ?? '') !== (b.defaultValue ?? '') && !partial) {
    push(out, a, { what: 'Default changed', risk: 'medium', status: 'structural', before: a.defaultValue ?? '(none)', after: b.defaultValue ?? '(none)', why: 'Existing rows keep their values; new inserts that omit the column get the new default. Counts and filters on the default value change over time.', oldReadsNew: 'ok', newReadsOld: 'ok' });
  }
  if (a.enumValues && b.enumValues) {
    const gone = a.enumValues.filter((v) => !b.enumValues!.includes(v));
    const fresh = b.enumValues.filter((v) => !a.enumValues!.includes(v));
    if (gone.length || fresh.length) push(out, a, { what: 'Allowed values changed', risk: 'depends', before: a.enumValues.join(', '), after: b.enumValues.join(', '), why: `${gone.length ? `Removed: ${gone.join(', ')} (old data may hold them). ` : ''}${fresh.length ? `Added: ${fresh.join(', ')} (old readers may reject them).` : ''}`, oldReadsNew: fresh.length ? 'check' : 'ok', newReadsOld: gone.length ? 'check' : 'ok' });
  }
}

function familyChange(a: Field, b: Field, out: Change[]) {
  const ta = typeText(a), tb = typeText(b);
  const f = a.family, g = b.family;
  const c = (risk: Risk, why: string, oldReadsNew: Compat, newReadsOld: Compat, check?: Check) => push(out, a, { what: 'Type changed', risk, after: tb, why, oldReadsNew, newReadsOld, check });
  const container = ['struct', 'array', 'map'];
  if (container.includes(f) || container.includes(g)) return c('high', `${ta} → ${tb}: a nested or list value became a different shape. Every reader of this field breaks.`, 'breaks', 'breaks');
  if (f === 'integer' && g === 'decimal') {
    const need = a.bits ? INT_DIGITS[a.bits] : undefined;
    const room = b.precision !== undefined ? b.precision - (b.scale ?? 0) : undefined;
    const fits = need !== undefined && room !== undefined ? room >= need : room === undefined;
    return c(fits ? 'low' : 'high', fits ? 'Every whole number fits. Old readers that expect whole numbers may get fractions in new data.' : `The decimal has ${room} digits before the point; ${a.bits}-bit integers can need ${need}. Large values overflow.`, 'check', fits ? 'ok' : 'check', fits ? undefined : { kind: 'decimal-digits', precision: b.precision!, scale: b.scale ?? 0 });
  }
  if (f === 'integer' && g === 'float') return c('medium', `Floats are approximate: whole numbers above ${b.bits === 32 ? '16,777,216 (2^24)' : '9,007,199,254,740,992 (2^53)'} lose their last digits. Ids and money should not be floats.`, 'check', 'check');
  if ((f === 'decimal' || f === 'float') && g === 'integer') return c('high', 'Fractions are dropped or rounded (depending on the system), and the old readers expecting fractions get whole numbers.', 'ok', 'check', { kind: 'whole-number' });
  if (f === 'decimal' && g === 'float') return c('medium', 'Floats are approximate: exact decimals (money) can turn into values like 0.30000000000000004, and sums drift.', 'check', 'check');
  if (f === 'float' && g === 'decimal') return c('medium', 'Values with more decimals than the scale are rounded; very large or small floats may not fit.', 'check', 'check', b.precision !== undefined ? { kind: 'decimal-digits', precision: b.precision, scale: b.scale ?? 0 } : undefined);
  if (g === 'string') return c('medium', `Every ${f} value can be written as text, but typed readers (and math, sorting, comparisons) now get strings: "10" sorts before "9".`, 'breaks', 'ok', b.length !== undefined ? { kind: 'length', length: b.length } : undefined);
  if (f === 'string' && ['integer', 'decimal', 'date', 'timestamp', 'boolean'].includes(g)) return c('high', `Text that doesn't parse as ${g} fails the load or becomes null.`, 'ok', 'check', { kind: 'castable', to: g as 'integer' });
  if (f === 'date' && g === 'timestamp') return c('medium', 'Old dates become midnight timestamps. Old readers expecting dates get times; equality with date literals can change.', 'check', 'ok');
  if (f === 'timestamp' && g === 'date') return c('high', 'The time of day is lost.', 'ok', 'check', { kind: 'no-time' });
  return c('high', `${ta} → ${tb} is not a safe conversion.`, 'check', 'check');
}

function widthChange(a: Field, b: Field, out: Change[]) {
  const tb = typeText(b);
  const c = (what: string, risk: Risk, why: string, oldReadsNew: Compat, newReadsOld: Compat, check?: Check) => push(out, a, { what, risk, after: tb, why, oldReadsNew, newReadsOld, check, status: risk === 'low' ? 'structural' : 'potential' });
  if (a.family === 'integer' && a.bits && b.bits && a.bits !== b.bits) {
    return b.bits > a.bits
      ? c('Integer widened', 'low', 'Every old value fits. Old readers with the narrower type can overflow on new, larger values.', 'check', 'ok')
      : c('Integer narrowed', 'high', `Values outside the ${b.bits}-bit range fail to load (or wrap, in some readers).`, 'ok', 'check', { kind: 'int-range', bits: b.bits });
  }
  if (a.family === 'float' && a.bits && b.bits && a.bits !== b.bits) {
    return b.bits > a.bits
      ? c('Float widened', 'low', 'Every old value fits exactly.', 'check', 'ok')
      : c('Float narrowed', 'high', '32-bit floats keep about 7 significant digits: values are rounded.', 'ok', 'check');
  }
  if (a.family === 'decimal' && (a.precision !== b.precision || (a.scale ?? 0) !== (b.scale ?? 0))) {
    const sa = a.scale ?? 0, sb = b.scale ?? 0;
    const ia = a.precision === undefined ? Infinity : a.precision - sa;
    const ib = b.precision === undefined ? Infinity : b.precision - sb;
    if (sb < sa) c('Decimal scale reduced', 'high', `Values with more than ${sb} decimal place${sb === 1 ? '' : 's'} are rounded (PostgreSQL rounds; others may round or reject).`, 'ok', 'check', { kind: 'scale', scale: sb });
    if (ib < ia) c('Decimal precision reduced', 'high', `Values with more than ${ib} digits before the point overflow and fail to load.`, 'ok', 'check', { kind: 'decimal-digits', precision: b.precision!, scale: sb });
    if (sb < sa || ib < ia) return;
    return c('Decimal precision increased', 'depends', 'Every old value fits. Old readers, file formats and fixed-width outputs declared with the old precision may not accept the wider values.', 'check', 'ok');
  }
  if (a.family === 'string' && a.length !== b.length) {
    if (b.length !== undefined && (a.length === undefined || b.length < a.length)) return c('Text length reduced', 'high', `Values longer than ${b.length} characters fail to load (PostgreSQL, BigQuery) or are cut, depending on the system.`, 'ok', 'check', { kind: 'length', length: b.length });
    return c('Text length increased', 'low', 'Every old value fits. Old readers with the shorter limit can reject longer new values.', 'check', 'ok');
  }
  if (a.family === 'binary' && a.length !== b.length && b.length !== undefined && (a.length === undefined || b.length < a.length)) {
    return c('Binary length reduced', 'high', `Values longer than ${b.length} bytes fail to load.`, 'ok', 'check');
  }
}

function tableKeys(base: Schema, inc: Schema, out: Change[]) {
  const keyOf = (s: Schema, what: string) => s.fields.filter((f) => f.constraints.includes(what)).map((f) => f.name);
  const same = (x: string[], y: string[]) => x.map((n) => n.toLowerCase()).sort().join() === y.map((n) => n.toLowerCase()).sort().join();
  const pk = [keyOf(base, 'primary key'), keyOf(inc, 'primary key')];
  if (!same(pk[0], pk[1])) {
    out.push({ path: '(table)', what: 'Primary key changed', risk: 'high', status: 'potential', before: pk[0].join(', ') || '(none)', after: pk[1].join(', ') || '(none)', why: 'What identifies a row changed. Upserts, merges and joins keyed on the old key now match different rows; old data may hold duplicates of the new key.', oldReadsNew: 'check', newReadsOld: 'check', check: pk[1].length ? { kind: 'duplicates', columns: pk[1] } : undefined });
  }
  for (const [what, risk, why] of [
    ['partition key', 'high', 'The data layout changes: the table is rewritten or repartitioned, and queries filtering on the old partition column now scan everything.'],
    ['cluster key', 'medium', 'Clustering changes how data is sorted on disk; queries filtering on the old cluster columns may get slower. Results do not change.'],
  ] as const) {
    const k = [keyOf(base, what), keyOf(inc, what)];
    if (!same(k[0], k[1])) out.push({ path: '(table)', what: `${what[0].toUpperCase()}${what.slice(1)} changed`, risk, status: 'structural', before: k[0].join(', ') || '(none)', after: k[1].join(', ') || '(none)', why, oldReadsNew: 'ok', newReadsOld: 'ok' });
  }
}

// --- renames ---
const tokensOf = (n: string) => n.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
function lev(a: string, b: string): number {
  const d = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0];
    d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const t = d[j];
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = t;
    }
  }
  return d[b.length];
}
export function nameScore(a: string, b: string): number {
  const ta = tokensOf(a), tb = tokensOf(b);
  const hit = ta.filter((t) => tb.some((u) => t === u || (Math.min(t.length, u.length) >= 3 && (t.startsWith(u) || u.startsWith(t))))).length;
  const tok = ta.length + tb.length ? (2 * hit) / (ta.length + tb.length) : 0;
  const x = ta.join(''), y = tb.join('');
  const edit = Math.max(x.length, y.length) ? 1 - lev(x.slice(0, 64), y.slice(0, 64)) / Math.max(x.length, y.length, 1) : 0;
  return Math.max(tok, edit);
}

function overlap(x: Cell[] | undefined, y: Cell[] | undefined): number | null {
  if (!x || !y) return null;
  const sx = new Set(x.slice(0, 5000).filter((v) => v !== null && v !== ''));
  const sy = new Set(y.slice(0, 5000).filter((v) => v !== null && v !== ''));
  if (!sx.size || !sy.size) return null;
  let both = 0;
  for (const v of sx) if (sy.has(v)) both++;
  return both / Math.min(sx.size, sy.size);
}

function pairRenames(removed: Field[], added: Field[], base: Schema, inc: Schema) {
  const parent = (p: string) => p.slice(0, Math.max(0, p.lastIndexOf('.')));
  const cands: { from: Field; to: Field; score: number; reasons: string[] }[] = [];
  for (const a of removed) {
    for (const b of added) {
      if (parent(a.path) !== parent(b.path)) continue;
      const n = nameScore(a.name, b.name);
      const sameType = typeText(a) === typeText(b);
      const sameFamily = a.family === b.family;
      const samePos = a.position === b.position;
      const ov = overlap(base.data?.columns.get(a.path), inc.data?.columns.get(b.path));
      const reasons: string[] = [];
      if (n >= 0.5) reasons.push(`similar name (${Math.round(n * 100)}%)`);
      if (sameType) reasons.push('same type');
      else if (sameFamily) reasons.push(`same kind of type (${a.family})`);
      if (samePos) reasons.push('same position');
      if (ov !== null && ov >= 0.5) reasons.push(`${Math.round(ov * 100)}% of sample values shared`);
      const score = n * 0.55 + (sameType ? 0.25 : sameFamily ? 0.1 : 0) + (samePos ? 0.1 : 0) + (ov ?? 0) * 0.3;
      if ((n >= 0.5 && sameFamily) || (ov !== null && ov >= 0.8) || (samePos && sameType && removed.length === 1 && added.length === 1)) cands.push({ from: a, to: b, score: Math.min(1, score), reasons });
    }
  }
  cands.sort((x, y) => y.score - x.score);
  const out: typeof cands = [];
  for (const c of cands) if (!out.some((o) => o.from === c.from || o.to === c.to)) out.push(c);
  return out;
}

// --- where the user's SQL mentions a changed column (a name match, not a parse) ---
function usages(sql: string, changes: Change[]) {
  const toks = tokenize(sql);
  for (const c of changes) {
    if (c.path === '(table)' || c.what === 'Added') continue;
    const name = c.path.split('.').pop()!.replace('[]', '').toLowerCase();
    const lines = [...new Set(toks.filter((t) => (t.t === 'word' || t.t === 'ident') && t.v.toLowerCase() === name).map((t) => t.line))];
    if (lines.length) c.usedIn = lines;
  }
}

// --- provided data against the declared schema ---
const MAX_ROWS_LISTED = 5;
function checkData(data: Schema, declared: Schema): DataCheck[] {
  const out: DataCheck[] = [];
  const cols = data.data!.columns;
  const find = (path: string) => [...cols.keys()].find((k) => k.toLowerCase() === path.toLowerCase());
  for (const f of walk(declared.fields)) {
    const k = find(f.path);
    if (!k) continue;
    const vals = cols.get(k)!;
    const tests: [string, (v: string) => boolean][] = [];
    if (f.family === 'integer') {
      tests.push(['not a whole number', (v) => !/^[+-]?\d+$/.test(v.trim())]);
      if (f.bits) {
        const lim = 2n ** BigInt(f.bits - 1);
        tests.push([`outside the ${f.bits}-bit range`, (v) => /^[+-]?\d+$/.test(v.trim()) && (BigInt(v.trim()) >= lim || BigInt(v.trim()) < -lim)]);
      }
    }
    if (f.family === 'decimal' || f.family === 'float') tests.push(['not a number', (v) => !isNum(v)]);
    if (f.family === 'decimal' && f.precision !== undefined) {
      const s = f.scale ?? 0;
      tests.push([`more than ${f.precision - s} digits before the point`, (v) => isNum(v) && intDigits(v) > f.precision! - s]);
      tests.push([`more than ${s} decimal place${s === 1 ? '' : 's'} (rounded)`, (v) => isNum(v) && fracDigits(v) > s]);
    }
    if (f.family === 'string' && f.length !== undefined) tests.push([`longer than ${f.length} characters`, (v) => [...v].length > f.length!]);
    if (f.family === 'boolean') tests.push(['not true/false', (v) => !/^(true|false|0|1)$/i.test(v.trim())]);
    if (f.family === 'date' || f.family === 'timestamp') tests.push([`not a ${f.family}`, (v) => parseTs(v) === null]);
    const nullTest: [string, (v: Cell) => boolean] = ['empty, but the column is NOT NULL', (v) => v === null || isNullish(v)];
    const results = tests.map(([what]) => ({ what, count: 0, rows: [] as number[] }));
    const nulls = { what: nullTest[0], count: 0, rows: [] as number[] };
    vals.forEach((v, r) => {
      if (v === null || isNullish(v)) {
        if (f.nullable === false) { nulls.count++; if (nulls.rows.length < MAX_ROWS_LISTED) nulls.rows.push(r + 1); }
        return;
      }
      tests.forEach(([, t], i) => {
        if (t(v)) { results[i].count++; if (results[i].rows.length < MAX_ROWS_LISTED) results[i].rows.push(r + 1); }
      });
    });
    for (const x of [...results, ...(f.nullable === false ? [nulls] : [])]) out.push({ path: f.path, what: x.what, count: x.count, rows: x.rows, checked: vals.length });
  }
  return out.sort((a, b) => b.count - a.count);
}

const intDigits = (v: string) => v.trim().replace(/^[+-]/, '').split('.')[0].replace(/^0+(?=\d)/, '').replace(/^0$/, '').length;
const fracDigits = (v: string) => (v.trim().split('.')[1] ?? '').replace(/0+$/, '').length;
