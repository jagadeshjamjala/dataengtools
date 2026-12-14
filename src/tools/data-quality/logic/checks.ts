// The 25 checks (DQ-001…025) over a table and its profiles. Everything here is an observation about the data;
// business-rule failures come from rules the user writes (Phase 17). Pure.
import { isNum, parseTs } from '../../mismatch/logic/parse';
import type { Cell, Table } from '../../mismatch/logic/types';
import { isNullCell, type ColumnProfile } from './profile';
import { sensitiveColumn } from './sensitive';

export type Dimension = 'completeness' | 'uniqueness' | 'validity' | 'consistency' | 'timeliness' | 'integrity' | 'distribution' | 'accuracy';
export type Severity = 'high' | 'medium' | 'low' | 'info';
export type Status = 'confirmed' | 'suspected' | 'info';
export type RuleId = string;

type Meta = { id: RuleId; title: string; dimension: Dimension; severity: Severity; why: string; fix: string };
export const RULES: Meta[] = [
  { id: 'DQ-001', title: 'Completely empty column', dimension: 'completeness', severity: 'medium', why: 'Every value is empty. The column carries nothing: often a field the source stopped sending, or a mapping that points at the wrong field.', fix: 'Check the source mapping. Drop the column if it is meant to be empty.' },
  { id: 'DQ-002', title: 'High share of empty values', dimension: 'completeness', severity: 'medium', why: 'Most values are missing. Counts, averages and joins on this column cover only part of the data.', fix: 'Find out whether missing is expected (optional field) or a load problem (a column added late, a broken mapping).' },
  { id: 'DQ-003', title: 'Exact duplicate rows', dimension: 'uniqueness', severity: 'high', why: 'The same row appears more than once. Sums and counts are inflated; usually a re-run load, an overlapping extract or a join that fanned out.', fix: 'Find where the copy came from before deleting: a load that ran twice, or two extracts that overlap.' },
  { id: 'DQ-004', title: 'Duplicates in a column that looks like a key', dimension: 'uniqueness', severity: 'high', why: 'Almost every value is unique, so this looks like an identifier, but a few repeat. Joins on it multiply rows; lookups return two answers.', fix: 'Look at the repeated keys: two versions of a record (keep the latest?), a reused id, or a load that ran twice.' },
  { id: 'DQ-005', title: 'Mixed data types', dimension: 'validity', severity: 'medium', why: 'Most values are numbers or dates, but some are not. A typed load fails on them, or the column falls back to text.', fix: 'Check each odd value: a unit, a thousands separator, a placeholder, or a shifted column.' },
  { id: 'DQ-006', title: 'Column with a single value', dimension: 'distribution', severity: 'low', why: 'Every non-empty value is the same. Sometimes right (a filter applied upstream), often a default that was never overwritten.', fix: 'Confirm it should not vary; drop it if it carries no information.' },
  { id: 'DQ-007', title: 'Negative values where most are positive', dimension: 'validity', severity: 'medium', why: 'A column of positive values (by its name or its data) has some negatives. They can be valid (refunds, corrections) or a sign error.', fix: 'Check whether negatives are allowed here. If they are refunds, consider a separate column or a type flag.' },
  { id: 'DQ-008', title: 'Statistical outliers', dimension: 'distribution', severity: 'low', why: 'Values far outside the bulk of the column (beyond 3 × the interquartile range from the quartiles; not checked when most values are identical). Outliers are not necessarily wrong.', fix: 'Check the extreme values: a unit mix-up (cents vs dollars), a typo, a test record, or a genuine large value.' },
  { id: 'DQ-009', title: 'Invalid email addresses', dimension: 'validity', severity: 'medium', why: 'Values in an email column that do not have the shape name@domain.tld. Messages to them bounce; joins on email miss.', fix: 'Fix at the form or source; trim spaces; decide whether placeholders like "none" should be empty.' },
  { id: 'DQ-010', title: 'Dates that do not exist', dimension: 'validity', severity: 'high', why: 'Values shaped like dates that are not real dates (month 13, February 30). A typed load fails or silently shifts them.', fix: 'Fix them at the source. Never guess the intended date.' },
  { id: 'DQ-011', title: 'Dates in the future', dimension: 'timeliness', severity: 'medium', why: 'Values later than today. Fine for due dates and schedules; for event times (created, ordered, paid) it points at a time zone or typing error.', fix: 'Check whether this column can hold future dates. If not, look at time zones and the year of the bad values.' },
  { id: 'DQ-012', title: 'Missing dates in a daily series', dimension: 'completeness', severity: 'medium', why: 'The column has a value for almost every day, but some days are missing. A partition or load may have failed; weekends and holidays may also be expected gaps.', fix: 'Check the loads for the missing days, and backfill them if they should be there.' },
  { id: 'DQ-013', title: 'Same category written differently', dimension: 'consistency', severity: 'medium', why: 'Values that differ only in case, spaces or punctuation ("New York", "new york", "NewYork"). Group-bys split one category into several.', fix: 'Map the variants to one spelling (a lookup table) and fix the input that creates them.' },
  { id: 'DQ-014', title: 'Leading or trailing spaces', dimension: 'consistency', severity: 'low', why: '"Paris " is not "Paris": joins, filters and distinct counts split on the space.', fix: 'Trim on load, and find the source that adds them.' },
  { id: 'DQ-015', title: 'Several ways of writing "no value"', dimension: 'consistency', severity: 'medium', why: 'Empty cells, NULL and N/A in one column. A reader treats only some as missing; the rest become text, so null counts are wrong.', fix: 'Agree on one representation, or list every token as null in your reader.' },
  { id: 'DQ-016', title: 'Orphan foreign keys', dimension: 'integrity', severity: 'high', why: 'Values with no match in the related file.', fix: 'Check whether the related file is complete and from the same time.' },
  { id: 'DQ-017', title: 'Possible primary key', dimension: 'uniqueness', severity: 'info', why: 'Unique and never empty in this data, so it can identify a row. A sample cannot prove it will stay unique.', fix: 'If it is the key, enforce it (a unique test or constraint) so a duplicate fails the load.' },
  { id: 'DQ-018', title: 'Placeholder values', dimension: 'validity', severity: 'medium', why: 'Values often used to mean "unknown" (-1, 9999, 1900-01-01, 9999-12-31, "unknown", "test"). They pass type checks but distort averages, ranges and date math.', fix: 'Replace them with real nulls, or document what each placeholder means.' },
  { id: 'DQ-019', title: 'Distribution change against a baseline', dimension: 'distribution', severity: 'medium', why: 'The column looks different from the baseline.', fix: 'Check whether the source, a filter or the business changed.' },
  { id: 'DQ-020', title: 'Record count change against a baseline', dimension: 'completeness', severity: 'medium', why: 'The row count changed more than expected against the baseline.', fix: 'Compare the loads: a partition missing, a load run twice, or a filter changed.' },
  { id: 'DQ-021', title: 'Values in the wrong order across columns', dimension: 'consistency', severity: 'high', why: 'Rows where a column that should come later is earlier (end before start, shipped before ordered, max below min).', fix: 'Check these rows: swapped columns, a time zone shift, or a default date in one of them.' },
  { id: 'DQ-022', title: 'Broken one-to-one mapping between columns', dimension: 'consistency', severity: 'medium', why: 'Almost every value of one column always comes with the same value of another (zip → city, product_id → name), but a few do not. Usually a typo or a stale copy.', fix: 'Look at the codes with more than one partner and keep the correct one; consider a lookup table as the single source.' },
  { id: 'DQ-023', title: 'Unusually long text', dimension: 'validity', severity: 'low', why: 'Values far longer than the rest of the column (or over the 32,767 characters a spreadsheet cell holds). Often merged fields or a missing delimiter.', fix: 'Check whether the long values are real; if not, look at how the file was written.' },
  { id: 'DQ-024', title: 'Rare categories', dimension: 'validity', severity: 'low', why: 'In a column with a few repeated categories, these values appear only once. Without a list of allowed values this is a hint, not a failure.', fix: 'Check each: a typo, a test value, or a real new category.' },
  { id: 'DQ-025', title: 'Possibly sensitive data', dimension: 'validity', severity: 'info', why: 'The column name or its values look like personal or secret data. Detection is not exhaustive: review the columns yourself before sharing.', fix: 'Mask or drop it before sharing the file (a masking tool is planned for this site).' },
];

export type Finding = {
  rule: RuleId;
  title: string;
  dimension: Dimension;
  severity: Severity;
  status: Status;
  columns: string[];
  count: number; // affected rows or values
  detail: string; // counts and column names only
  why: string;
  fix: string;
  examples: string[]; // cell values: on screen only, never in the summary export
  rows: number[]; // first affected row numbers (1-based data rows)
};

export type Options = { today: string; nullShare: number; outlierK: number };
export const DEFAULT_OPTIONS = (): Options => ({ today: new Date().toISOString().slice(0, 10), nullShare: 0.5, outlierK: 3 });

const ROWS = 20;
const EXAMPLES = 5;
const meta = (id: RuleId) => RULES.find((r) => r.id === id)!;
const fmt = (n: number) => n.toLocaleString('en-US');
const num = (x: number) => String(Number(x.toPrecision(6)));
const pct = (x: number) => `${(x * 100).toFixed(x < 0.1 ? 1 : 0)}%`;
const KEY_NAME = /(^|_|\b)(id|key|code|uuid|guid|number|no|num|sku)$|Id$/i;
const NON_NEGATIVE = /amount|qty|quantity|price|count|age|total|cost|weight|duration|units|revenue|salary|stock/i;
const ORDER_PAIRS: [RegExp, RegExp][] = [
  [/start/i, /end/i], [/begin/i, /(end|finish)/i], [/(^|_)from($|_)/i, /(^|_)to($|_)/i], [/created/i, /(updated|modified)/i],
  [/order(ed)?(_?(date|at|time))/i, /ship(ped)?(_?(date|at|time))/i], [/ship(ped)?(_?(date|at|time))/i, /deliver(ed|y)?(_?(date|at|time))/i],
  [/order(ed)?(_?(date|at|time))/i, /deliver(ed|y)?(_?(date|at|time))/i], [/open(ed)?/i, /close(d)?/i], [/issue(d)?/i, /(due|expir)/i],
  [/birth/i, /death/i], [/(^|_)min($|_)/i, /(^|_)max($|_)/i], [/valid_?from/i, /valid_?to/i],
];
const SENTINEL_NUM = new Set(['-1', '-9', '-99', '-999', '-9999', '9999', '99999', '999999', '9999999', '99999999']);
const SENTINEL_DATE = /^(1900-01-01|1899-12-3[01]|1970-01-01|1753-01-01|0001-01-01|9999-12-31|2099-12-31|2999-12-31)/;
const SENTINEL_TEXT = new Set(['unknown', 'tbd', 'tba', 'test', 'xxx', 'xx', 'x', 'dummy', 'default', '?', '??', 'na', 'none', 'n/a', 'unk', 'placeholder', 'asdf']);
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,255}\.[A-Za-z]{2,24}$/;
const DATE_SHAPED = /^\s*\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}(\s|T|$)/;

export function runChecks(t: Table, profiles: ColumnProfile[], o: Options): Finding[] {
  const out: Finding[] = [];
  const add = (id: RuleId, f: Partial<Finding> & Pick<Finding, 'columns' | 'count' | 'detail'>, status: Status = 'suspected') => {
    const m = meta(id);
    out.push({ rule: id, title: m.title, dimension: m.dimension, severity: m.severity, status, why: m.why, fix: m.fix, examples: [], rows: [], ...f });
  };
  const rowsWhere = (col: Cell[], test: (v: string, r: number) => boolean) => {
    const rows: number[] = [];
    const examples: string[] = [];
    let count = 0;
    col.forEach((v, r) => {
      if (isNullCell(v) || !test(v as string, r)) return;
      count++;
      if (rows.length < ROWS) rows.push(r + 1);
      if (examples.length < EXAMPLES && !examples.includes(v as string)) examples.push(v as string);
    });
    return { count, rows, examples };
  };
  const todayMs = Date.UTC(+o.today.slice(0, 4), +o.today.slice(5, 7) - 1, +o.today.slice(8, 10) + 1); // after the end of today

  // Row-level: exact duplicates.
  if (t.rows > 1) {
    const seen = new Map<string, number>();
    const rows: number[] = [];
    let dup = 0;
    for (let r = 0; r < t.rows; r++) {
      const k = t.data.map((c) => c[r] ?? '\u0000').join('\u0001');
      if (seen.has(k)) { dup++; if (rows.length < ROWS) rows.push(r + 1); } else seen.set(k, r);
    }
    if (dup) add('DQ-003', { columns: [], count: dup, rows, detail: `${fmt(dup)} row(s) repeat an earlier row exactly (${pct(dup / t.rows)} of rows).` }, 'confirmed');
  }

  for (const p of profiles) {
    const col = t.data[p.index];
    const present = p.rows - p.nulls;
    const c = [p.name];
    if (p.kind === 'empty') { add('DQ-001', { columns: c, count: p.rows, detail: `${p.name}: all ${fmt(p.rows)} values empty.` }, 'confirmed'); continue; }
    if (p.nulls / p.rows >= o.nullShare) add('DQ-002', { columns: c, count: p.nulls, detail: `${p.name}: ${pct(p.nulls / p.rows)} empty (${fmt(p.nulls)} of ${fmt(p.rows)}).` }, 'confirmed');

    // Key-like column with a few repeats.
    if (KEY_NAME.test(p.name) && present >= 10 && p.distinct < present && p.distinct / present >= 0.9) {
      const counts = new Map<string, number>();
      for (const v of col) if (!isNullCell(v)) counts.set(v as string, (counts.get(v as string) ?? 0) + 1);
      const repeated = new Set([...counts].filter(([, n]) => n > 1).map(([v]) => v));
      const r = rowsWhere(col, (v) => repeated.has(v));
      add('DQ-004', { columns: c, ...r, detail: `${p.name}: ${fmt(repeated.size)} value(s) repeat, in ${fmt(r.count)} rows; ${pct(p.distinct / present)} of values are distinct.` });
    }
    if (p.distinct === present && p.nulls === 0 && p.rows >= 2 && p.kind !== 'boolean') add('DQ-017', { columns: c, count: 0, detail: `${p.name}: unique and never empty across ${fmt(p.rows)} rows.` }, 'info');

    // Mixed types: a numeric or date column with odd values.
    const dom = (['number', 'date'] as const).find((k) => p.kinds[k] / present >= 0.8);
    if (dom && present >= 5 && p.kinds[dom] < present) {
      const r = rowsWhere(col, (v) => (dom === 'number' ? !isNum(v) : parseTs(v) === null && !DATE_SHAPED.test(v)));
      if (r.count) add('DQ-005', { columns: c, ...r, detail: `${p.name}: ${fmt(r.count)} value(s) are not ${dom === 'number' ? 'numbers' : 'dates'} in a ${dom} column.` });
    }
    if (p.distinct === 1 && present >= 2) add('DQ-006', { columns: c, count: present, examples: [p.top[0].value], detail: `${p.name}: one value in all ${fmt(present)} non-empty rows.` }, 'confirmed');

    if (p.numeric) {
      const neg = rowsWhere(col, (v) => isNum(v) && Number(v) < 0);
      if (neg.count && neg.count < present && (NON_NEGATIVE.test(p.name) || neg.count / present <= 0.05)) {
        add('DQ-007', { columns: c, ...neg, detail: `${p.name}: ${fmt(neg.count)} negative of ${fmt(present)} (${pct(neg.count / present)}).` });
      }
      const { q1, q3 } = p.numeric;
      const iqr = q3 - q1;
      const lo = q1 - o.outlierK * iqr, hi = q3 + o.outlierK * iqr;
      const test = iqr > 0 ? (x: number) => x < lo || x > hi : null;
      const how = `outside ${num(lo)} … ${num(hi)} (${o.outlierK} × IQR)`;
      if (test && present >= 20) {
        const r = rowsWhere(col, (v) => isNum(v) && test!(Number(v)));
        if (r.count) add('DQ-008', { columns: c, ...r, detail: `${p.name}: ${fmt(r.count)} value(s) ${how}.` });
      }
    }

    const emailCol = /e[-_]?mail/i.test(p.name) || (present >= 5 && col.filter((v) => !isNullCell(v) && EMAIL.test((v as string).trim())).length / present >= 0.5);
    if (emailCol) {
      const r = rowsWhere(col, (v) => !EMAIL.test(v.trim()));
      if (r.count) add('DQ-009', { columns: c, ...r, detail: `${p.name}: ${fmt(r.count)} of ${fmt(present)} values are not shaped like an email address.` }, 'confirmed');
    }

    if (p.kind === 'date' || p.kind === 'timestamp' || p.kinds.date / present >= 0.5) {
      const bad = rowsWhere(col, (v) => DATE_SHAPED.test(v) && parseTs(v) === null);
      if (bad.count) add('DQ-010', { columns: c, ...bad, detail: `${p.name}: ${fmt(bad.count)} value(s) shaped like dates that do not exist.` }, 'confirmed');
      const future = rowsWhere(col, (v) => { const x = parseTs(v); return !!x && x.ms.length > 0 && Math.min(...x.ms) >= todayMs; });
      if (future.count) add('DQ-011', { columns: c, ...future, detail: `${p.name}: ${fmt(future.count)} value(s) after ${o.today}.` });
      if (p.kind === 'date') gaps(p, col);
    }

    if (p.kind === 'text' && present >= 10 && p.distinct <= 50 && p.distinct / present <= 0.5) {
      // Variants: same letters and digits, different case, spaces or punctuation.
      const groups = new Map<string, string[]>();
      for (const { value } of countsOf(col)) {
        const k = value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
        groups.set(k, [...(groups.get(k) ?? []), value]);
      }
      const variants = [...groups.values()].filter((g) => g.length > 1);
      if (variants.length) {
        const set = new Set(variants.flat());
        const r = rowsWhere(col, (v) => set.has(v));
        add('DQ-013', { columns: c, count: r.count, rows: r.rows, examples: variants.slice(0, 3).map((g) => g.join(' / ')), detail: `${p.name}: ${variants.length} categor${variants.length === 1 ? 'y has' : 'ies have'} several spellings.` });
      }
      // Rare categories: once in a column of repeated values (spelling variants excluded).
      const variantSet = new Set(variants.flat());
      const rare = countsOf(col).filter((x) => x.count === 1 && !variantSet.has(x.value));
      if (!emailCol && present >= 50 && rare.length && rare.length <= 5 && p.distinct - rare.length >= 2) {
        const set = new Set(rare.map((x) => x.value));
        const r = rowsWhere(col, (v) => set.has(v));
        add('DQ-024', { columns: c, ...r, detail: `${p.name}: ${rare.length} value(s) appear once among ${fmt(present)}.` });
      }
    }

    if (p.edgeSpaces) {
      const r = rowsWhere(col, (v) => /^[ \t]|[ \t]$/.test(v));
      add('DQ-014', { columns: c, ...r, examples: r.examples.map((x) => JSON.stringify(x)), detail: `${p.name}: ${fmt(p.edgeSpaces)} value(s).` }, 'confirmed');
    }
    const forms = Object.keys(p.nullForms);
    if (forms.length >= 2) add('DQ-015', { columns: c, count: p.nulls, examples: forms.map((f) => (f === '' ? '(empty)' : f)), detail: `${p.name}: ${forms.length} forms: ${forms.map((f) => `${f === '' ? '(empty)' : f} ${fmt(p.nullForms[f])}`).join(', ')}.` });

    const sentinel = rowsWhere(col, (v) => {
      const x = v.trim();
      return (p.numeric !== undefined && SENTINEL_NUM.has(x)) || ((p.kind === 'date' || p.kind === 'timestamp') && SENTINEL_DATE.test(x)) || (p.kind === 'text' && SENTINEL_TEXT.has(x.toLowerCase()));
    });
    if (sentinel.count) add('DQ-018', { columns: c, ...sentinel, detail: `${p.name}: ${fmt(sentinel.count)} value(s).` });

    if (p.kind === 'text' && p.lengths.max >= 1000 && (p.lengths.max > 32767 || p.lengths.max > 20 * p.lengths.mean)) {
      const r = rowsWhere(col, (v) => v.length > 32767 || (v.length >= 1000 && v.length > 20 * p.lengths.mean));
      add('DQ-023', { columns: c, count: r.count, rows: r.rows, detail: `${p.name}: longest ${fmt(p.lengths.max)} characters; average ${Math.round(p.lengths.mean)}.` });
    }

    const s = sensitiveColumn(p.name, col.filter((v): v is string => !isNullCell(v)));
    if (s) add('DQ-025', { columns: c, count: 0, detail: `${p.name}: ${s.category} (by ${s.by}${s.share !== undefined ? `, ${pct(s.share)} of sampled values` : ''}).` }, 'info');
  }

  crossColumn();
  dependencies();
  return out;

  function countsOf(col: Cell[]) {
    const m = new Map<string, number>();
    for (const v of col) if (!isNullCell(v)) m.set(v as string, (m.get(v as string) ?? 0) + 1);
    return [...m].map(([value, count]) => ({ value, count }));
  }

  function gaps(p: ColumnProfile, col: Cell[]) {
    const days = new Set<number>();
    for (const v of col) {
      const x = !isNullCell(v) && parseTs(v as string);
      if (x && x.ms.length === 1) days.add(Math.floor(x.ms[0] / 86400000));
    }
    const sorted = [...days].sort((a, b) => a - b);
    if (sorted.length < 10) return;
    const span = sorted[sorted.length - 1] - sorted[0] + 1;
    if (span > 3660 || sorted.length / span < 0.6) return; // not a daily series
    const missing: number[] = [];
    for (let i = 1; i < sorted.length; i++) for (let d = sorted[i - 1] + 1; d < sorted[i]; d++) missing.push(d);
    if (!missing.length) return;
    const iso = (d: number) => new Date(d * 86400000).toISOString().slice(0, 10);
    add('DQ-012', { columns: [p.name], count: missing.length, examples: missing.slice(0, EXAMPLES).map(iso), detail: `${p.name}: ${fmt(missing.length)} day(s) missing between ${iso(sorted[0])} and ${iso(sorted[sorted.length - 1])}.` });
  }

  function crossColumn() {
    const comparable = profiles.filter((p) => p.kind === 'date' || p.kind === 'timestamp' || p.numeric);
    for (const a of comparable) {
      for (const b of comparable) {
        if (a === b || (a.numeric ? !b.numeric : !!b.numeric)) continue;
        if (!ORDER_PAIRS.some(([x, y]) => x.test(a.name) && y.test(b.name) && !y.test(a.name))) continue;
        const ca = t.data[a.index], cb = t.data[b.index];
        const val = (v: Cell) => (isNullCell(v) ? null : a.numeric ? (isNum(v as string) ? Number(v) : null) : parseTs(v as string)?.ms[0] ?? null);
        const rows: number[] = [];
        const examples: string[] = [];
        let count = 0;
        for (let r = 0; r < t.rows; r++) {
          const x = val(ca[r]), y = val(cb[r]);
          if (x === null || y === null || y >= x) continue;
          count++;
          if (rows.length < ROWS) rows.push(r + 1);
          if (examples.length < EXAMPLES) examples.push(`${ca[r]} > ${cb[r]}`);
        }
        if (count) add('DQ-021', { columns: [a.name, b.name], count, rows, examples, detail: `${fmt(count)} row(s) where ${b.name} is before ${a.name}.` });
      }
    }
  }

  // X → Y holds for at least 95% of X's values (with 2+ rows each) but not all.
  function dependencies() {
    const sampleRows = Math.min(t.rows, 100_000);
    const xs = profiles.filter((p) => p.kind !== 'empty' && p.distinct >= 3 && p.distinct <= sampleRows / 2 && /(id|code|zip|postal|postcode|sku|iso|country|state)$/i.test(p.name)).slice(0, 10);
    const ys = profiles.filter((p) => p.kind === 'text' && p.distinct >= 2).slice(0, 20);
    for (const x of xs) {
      for (const y of ys) {
        if (x === y) continue;
        const pairs = new Map<string, Map<string, number>>();
        for (let r = 0; r < sampleRows; r++) {
          const a = t.data[x.index][r], b = t.data[y.index][r];
          if (isNullCell(a) || isNullCell(b)) continue;
          const m = pairs.get(a as string) ?? new Map<string, number>();
          m.set(b as string, (m.get(b as string) ?? 0) + 1);
          pairs.set(a as string, m);
        }
        // Rows that disagree with their key's most common partner; at most 5% of rows with a repeated key.
        const multi = [...pairs].filter(([, m]) => [...m.values()].reduce((s, n) => s + n, 0) >= 2);
        const broken = multi.filter(([, m]) => m.size > 1);
        const total = multi.reduce((s, [, m]) => s + [...m.values()].reduce((a, b) => a + b, 0), 0);
        const off = broken.reduce((s, [, m]) => s + [...m.values()].reduce((a, b) => a + b, 0) - Math.max(...m.values()), 0);
        if (multi.length < 3 || !broken.length || off / total > 0.05 || broken.length / multi.length > 0.2) continue;
        const bad = new Set(broken.map(([k]) => k));
        const rows: number[] = [];
        for (let r = 0; r < sampleRows && rows.length < ROWS; r++) if (bad.has(t.data[x.index][r] as string)) rows.push(r + 1);
        add('DQ-022', {
          columns: [x.name, y.name], count: broken.length, rows,
          examples: broken.slice(0, 3).map(([k, m]) => `${k}: ${[...m.keys()].slice(0, 3).join(' / ')}`),
          detail: `${x.name} → ${y.name}: ${fmt(broken.length)} of ${fmt(multi.length)} ${x.name} values have more than one ${y.name}${sampleRows < t.rows ? ` (first ${fmt(sampleRows)} rows)` : ''}.`,
        });
      }
    }
  }
}
