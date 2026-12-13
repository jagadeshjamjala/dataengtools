// CSV Autopsy: bytes in, report out. Runs the 20 checks in one pass over the records. Pure.
import { byteOffsets, decode, type Encoding } from './decode';
import { looksLikeHeader, resolveDialect, type DialectChoice } from './dialect';
import { ruleById, type RuleId, type Severity, type Status } from './rules';
import { scan, type Dialect, type Rec } from './scan';
import { dateFamily, hasEdgeSpace, INVISIBLE, isFormulaRisk, isNullish, kindOfValue, type DateFamily, type ValueKind } from './values';

export type Options = DialectChoice & { header: 'auto' | 'yes' | 'no'; encoding: 'auto' | Encoding };
export const DEFAULT_OPTIONS: Options = { delimiter: 'auto', quote: '"', escape: '"', header: 'auto', encoding: 'auto' };

/** Where a finding was seen. `raw` and `note` can hold cell values: shown on screen only, never exported. */
export type Evidence = {
  record: number; // data record number, 1-based (0 = the header)
  line: number;
  endLine: number;
  byte: number;
  column?: string;
  expected?: number;
  actual?: number;
  note?: string;
  raw: string;
};

export type Finding = {
  rule: RuleId;
  title: string;
  severity: Severity;
  status: Status;
  count: number;
  detail: string; // counts and column names only, no cell values
  why: string;
  fix: string;
  evidence: Evidence[];
};

export type Report = {
  bytes: number;
  encoding: Encoding;
  bom: boolean;
  encodingNote?: string;
  dialect: Dialect;
  header: string[] | null;
  columns: number;
  records: number; // data records, blank ones excluded
  lines: number;
  endings: { crlf: number; lf: number; cr: number };
  finalNewline: boolean;
  findings: Finding[];
  /** What the reader code needs. */
  facts: { nullTokens: string[]; multiline: boolean; backslashEscapes: boolean; longestField: number; malformed: number };
};

const MAX_EVIDENCE = 5;
const RAW_MAX = 300;
const SEV_ORDER: Severity[] = ['high', 'medium', 'low', 'info'];
const STATUS_ORDER: Status[] = ['confirmed', 'suspected', 'info'];
const MOJIBAKE = /Ã[\u0080-\u00BF]|\u00E2\u20AC|�/;

type Ev = Omit<Evidence, 'byte'> & { start: number };
type Acc = { count: number; ev: Ev[]; status: Status; cols: Map<string, number>; notes: Map<string, number> };
type Col = {
  name: string;
  ws: number; wsEv: Ev[];
  invis: number; invisEv: Ev[];
  formula: number; formulaEv: Ev[];
  nulls: Map<string, { n: number; ev: Ev }>;
  kinds: Record<ValueKind, number>; kindEv: Record<ValueKind, Ev[]>;
  fams: Map<DateFamily, { n: number; ev: Ev }>; dmy?: Ev; mdy?: Ev;
  lenSum: number; lenN: number; longest: (Ev & { len: number })[];
};

const newCol = (name: string): Col => ({
  name, ws: 0, wsEv: [], invis: 0, invisEv: [], formula: 0, formulaEv: [], nulls: new Map(),
  kinds: { number: 0, date: 0, boolean: 0, text: 0 }, kindEv: { number: [], date: [], boolean: [], text: [] },
  fams: new Map(), lenSum: 0, lenN: 0, longest: [],
});
const push = <T>(arr: T[], x: T) => { if (arr.length < MAX_EVIDENCE) arr.push(x); };
const isBlank = (r: Rec) => r.fields.every((f, i) => f === '' && !r.quoted[i]);

export type Autopsy = { report: Report; text: string; dialect: Dialect; hasHeader: boolean };

export function autopsy(bytes: Uint8Array, o: Options = DEFAULT_OPTIONS, progress?: (fraction: number) => void): Autopsy {
  const dec = decode(bytes, o.encoding === 'auto' ? undefined : o.encoding);
  const text = dec.text;
  const dialect = resolveDialect(text, o);
  const acc = new Map<RuleId, Acc>();
  const hit = (id: RuleId, e: Ev | null, status: Status, opts: { col?: string; note?: string; n?: number } = {}) => {
    let a = acc.get(id);
    if (!a) acc.set(id, (a = { count: 0, ev: [], status, cols: new Map(), notes: new Map() }));
    a.count += opts.n ?? 1;
    if (STATUS_ORDER.indexOf(status) < STATUS_ORDER.indexOf(a.status)) a.status = status;
    if (opts.col !== undefined) a.cols.set(opts.col, (a.cols.get(opts.col) ?? 0) + (opts.n ?? 1));
    if (opts.note) a.notes.set(opts.note, (a.notes.get(opts.note) ?? 0) + (opts.n ?? 1));
    if (e) push(a.ev, e);
  };

  let hasHeader: boolean | undefined = o.header === 'auto' ? undefined : o.header === 'yes';
  let header: string[] | null = null;
  let expected = 0;
  let cols: Col[] = [];
  let records = 0;
  let seen = 0;
  let last: Rec | null = null;
  let malformed = 0;
  let multiline = false;
  let backslash = o.escape === '\\';
  let longestField = 0;
  const endings = { crlf: 0, lf: 0, cr: 0 };
  const lookForMojibake = !dec.invalid && MOJIBAKE.test(text);

  const ev = (r: Rec, record: number, extra: Partial<Ev> = {}): Ev => ({
    record, line: r.line, endLine: r.endLine, start: r.start,
    raw: r.end - r.start > RAW_MAX ? `${text.slice(r.start, r.start + RAW_MAX)}…` : text.slice(r.start, r.end),
    ...extra,
  });

  scan(text, dialect, (r) => {
    if (++seen % 5000 === 0) progress?.(r.end / text.length);
    last = r;
    if (r.term === '\r\n') endings.crlf++;
    else if (r.term === '\n') endings.lf++;
    else if (r.term === '\r') endings.cr++;

    if (seen === 1) {
      hasHeader ??= looksLikeHeader(r.fields);
      expected = r.fields.length;
      cols = r.fields.map((f, j) => newCol(hasHeader ? f : `column ${j + 1}`));
      if (hasHeader) {
        header = r.fields;
        checkHeader(r);
        quoteProblems(r, 0);
        return;
      }
    }

    if (isBlank(r)) {
      hit('CSV-012', ev(r, records + 1), 'confirmed', { note: r.fields.length > 1 ? 'only delimiters' : 'empty line' });
      return;
    }
    const n = ++records;
    quoteProblems(r, n);
    const unclosed = r.problems.some((p) => p.kind === 'unclosed-quote');
    if (lookForMojibake && MOJIBAKE.test(text.slice(r.start, r.end))) hit('CSV-005', ev(r, n), 'suspected');

    if (r.endLine > r.line && !unclosed) {
      multiline = true;
      hit('CSV-004', ev(r, n), 'info');
      if (swallowsRecords(r)) hit('CSV-002', ev(r, n, { note: 'a quoted value contains lines that look like whole records' }), 'suspected');
    }

    if (r.fields.length !== expected) {
      malformed++;
      hit('CSV-001', ev(r, n, { expected, actual: r.fields.length }), 'confirmed', { note: r.fields.length > expected ? 'too many fields' : 'too few fields' });
      if (r.fields.length > expected && !r.problems.length) hit('CSV-003', ev(r, n, { expected, actual: r.fields.length }), 'suspected');
      return;
    }
    if (unclosed || r.problems.some((p) => p.kind !== 'bare-quote')) malformed++;
    if (header && r.fields.every((f, j) => f.trim().toLowerCase() === header![j].trim().toLowerCase())) {
      hit('CSV-015', ev(r, n), 'confirmed');
      return;
    }
    if (unclosed) return;
    for (let j = 0; j < r.fields.length; j++) value(cols[j], r.fields[j], r.quoted[j], () => ev(r, n, { column: cols[j].name }));
  });

  function checkHeader(r: Rec) {
    const seenNames = new Map<string, string>();
    r.fields.forEach((f, j) => {
      const e = ev(r, 0, { column: f || `column ${j + 1}` });
      if (f.trim() === '') return hit('CSV-009', e, 'confirmed', { col: `column ${j + 1}` });
      const k = f.trim().toLowerCase();
      const prev = seenNames.get(k);
      if (prev === undefined) seenNames.set(k, f);
      else hit('CSV-008', e, prev === f ? 'confirmed' : 'suspected', { col: f, note: prev === f ? 'exact duplicate' : 'differs only in case or spaces' });
    });
  }

  function quoteProblems(r: Rec, n: number) {
    for (const p of r.problems) {
      if (p.kind === 'unclosed-quote') {
        hit('CSV-002', ev(r, n, { note: `the quote opened in field ${p.field + 1} never closes: lines ${r.line}–${r.endLine} were read as one value` }), 'confirmed');
      } else {
        if (p.kind === 'backslash-quote') backslash = true;
        const note = { 'backslash-quote': '\\" used as an escape', 'text-after-quote': 'text after a closing quote', 'bare-quote': 'quote inside an unquoted value' }[p.kind];
        hit('CSV-016', ev(r, n, { note: `${note} (field ${p.field + 1})` }), p.kind === 'bare-quote' ? 'suspected' : 'confirmed', { note });
      }
    }
  }

  // An unclosed quote that later closes looks like a long multi-line value whose lines each hold a full record.
  function swallowsRecords(r: Rec) {
    if (expected < 3) return false;
    return r.fields.some((f, j) => r.quoted[j] && /[\r\n]/.test(f) && f.split(/\r\n|\r|\n/).slice(1).some((l) => l.split(dialect.delimiter).length >= expected));
  }

  function value(c: Col, v: string, quoted: boolean, mk: () => Ev) {
    if (v.length > longestField) longestField = v.length;
    c.lenSum += v.length;
    c.lenN++;
    if (v.length >= 1000 && (c.longest.length < MAX_EVIDENCE || v.length > c.longest[c.longest.length - 1].len)) {
      c.longest.push({ ...mk(), len: v.length });
      c.longest.sort((a, b) => b.len - a.len);
      c.longest.length = Math.min(c.longest.length, MAX_EVIDENCE);
    }
    if (INVISIBLE.test(v)) { c.invis++; push(c.invisEv, mk()); }
    if (isNullish(v) && !(quoted && v !== '')) {
      const token = v.trim();
      const t = c.nulls.get(token);
      if (t) t.n++;
      else c.nulls.set(token, { n: 1, ev: { ...mk(), note: token === '' ? 'empty' : token } });
      return;
    }
    if (hasEdgeSpace(v)) { c.ws++; push(c.wsEv, { ...mk(), note: JSON.stringify(v) }); }
    if (isFormulaRisk(v)) { c.formula++; push(c.formulaEv, { ...mk(), note: JSON.stringify(v.slice(0, 80)) }); }
    const k = kindOfValue(v);
    c.kinds[k]++;
    push(c.kindEv[k], { ...mk(), note: JSON.stringify(v.slice(0, 80)) });
    if (k === 'date') {
      const d = dateFamily(v)!;
      const f = c.fams.get(d.family);
      if (f) f.n++;
      else c.fams.set(d.family, { n: 1, ev: { ...mk(), note: `${JSON.stringify(v)} (${d.family})` } });
      if (d.order === 'DMY') c.dmy ??= { ...mk(), note: `${JSON.stringify(v)} only works as day/month` };
      if (d.order === 'MDY') c.mdy ??= { ...mk(), note: `${JSON.stringify(v)} only works as month/day` };
    }
  }

  // After the pass: file-level and column-level findings.
  const lastRec = last as Rec | null;
  const finalNewline = !lastRec || lastRec.term !== '';
  if (lastRec && !finalNewline && seen > (hasHeader ? 1 : 0)) {
    const short = lastRec.fields.length < expected && !isBlank(lastRec);
    const open = lastRec.problems.some((p) => p.kind === 'unclosed-quote');
    if (short || open) hit('CSV-017', ev(lastRec, records, { expected, actual: lastRec.fields.length, note: open ? 'ends inside an open quote' : 'ends short of fields' }), 'suspected');
  }
  const kinds = (['crlf', 'lf', 'cr'] as const).filter((k) => endings[k] > 0);
  if (kinds.length > 1) hit('CSV-007', null, 'confirmed', { n: Math.min(...kinds.map((k) => endings[k])) });
  if (dec.bom) hit('CSV-006', null, 'info');
  if (dec.invalid) hit('CSV-005', null, 'confirmed', { n: dec.invalid.count });

  for (const c of cols) {
    if (c.invis) { hit('CSV-010', null, 'confirmed', { col: c.name, n: c.invis }); c.invisEv.forEach((e) => push(acc.get('CSV-010')!.ev, e)); }
    if (c.ws) { hit('CSV-013', null, 'confirmed', { col: c.name, n: c.ws }); c.wsEv.forEach((e) => push(acc.get('CSV-013')!.ev, e)); }
    if (c.formula) { hit('CSV-018', null, 'suspected', { col: c.name, n: c.formula }); c.formulaEv.forEach((e) => push(acc.get('CSV-018')!.ev, e)); }
    if (c.nulls.size >= 2) {
      hit('CSV-014', null, 'suspected', { col: c.name, n: [...c.nulls.values()].reduce((s, t) => s + t.n, 0) });
      for (const t of c.nulls.values()) push(acc.get('CSV-014')!.ev, t.ev);
    }
    const present = c.kinds.number + c.kinds.date + c.kinds.boolean + c.kinds.text;
    const dom = (['number', 'date', 'boolean'] as const).find((k) => c.kinds[k] / present >= 0.8);
    if (dom && present >= 5 && c.kinds[dom] < present) {
      hit('CSV-011', null, 'suspected', { col: c.name, n: present - c.kinds[dom], note: `${dom} column` });
      (['number', 'date', 'boolean', 'text'] as const).filter((k) => k !== dom).forEach((k) => c.kindEv[k].forEach((e) => push(acc.get('CSV-011')!.ev, { ...e, note: `${e.note} in a ${dom} column` })));
    }
    const fams = [...c.fams.values()];
    if (c.fams.size >= 2 || (c.dmy && c.mdy)) {
      hit('CSV-019', null, 'confirmed', { col: c.name, n: c.fams.size >= 2 ? Math.min(...fams.map((f) => f.n)) : 1 });
      if (c.fams.size >= 2) fams.forEach((f) => push(acc.get('CSV-019')!.ev, f.ev));
      for (const e of [c.dmy, c.mdy]) if (e) push(acc.get('CSV-019')!.ev, e);
    } else if (c.fams.has('slash day-month') && !c.dmy && !c.mdy && c.kinds.date >= 2) {
      hit('CSV-019', c.fams.get('slash day-month')!.ev, 'suspected', { col: c.name, note: 'day/month order unknown' });
    }
    const mean = c.lenN ? c.lenSum / c.lenN : 0;
    for (const l of c.longest) {
      const status = l.len > 32767 ? 'confirmed' : l.len > 20 * mean ? 'suspected' : null;
      if (status) hit('CSV-020', { ...l, note: `${l.len.toLocaleString('en-US')} characters (column average ${Math.round(mean)})` }, status, { col: c.name });
    }
  }

  const encodingNote = dec.invalid
    ? `Not valid UTF-8 (${dec.invalid.count} bad byte sequence${dec.invalid.count > 1 ? 's' : ''}, the first at byte ${dec.invalid.firstByte}). Read as ${dec.invalid.readAs === 'windows-1252' ? 'Windows-1252, an assumption: check the text looks right' : 'UTF-8 with � for the bad bytes; byte offsets after the first one are approximate'}.`
    : dec.guessed;

  const findings: Finding[] = [...acc].map(([id, a]) => {
    const rule = ruleById(id);
    return { rule: id, title: rule.title, severity: rule.severity, status: a.status, count: a.count, detail: detailOf(id, a), why: rule.why, fix: rule.fix, evidence: a.ev as unknown as Evidence[] };
  });
  findings.sort((a, b) => SEV_ORDER.indexOf(a.severity) - SEV_ORDER.indexOf(b.severity) || STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) || a.rule.localeCompare(b.rule));

  const allEv = findings.flatMap((f) => f.evidence as unknown as Ev[]);
  const bytePos = byteOffsets(text, allEv.map((e) => e.start), dec.encoding, dec.bom);
  for (const f of findings) {
    f.evidence = (f.evidence as unknown as Ev[]).map(({ start, ...e }) => ({ ...e, byte: bytePos.get(start)! }));
  }

  const nullTokens = [...new Set(cols.flatMap((c) => [...c.nulls.keys()]))].filter((t) => t !== '').sort();

  progress?.(1);
  const report: Report = {
    bytes: bytes.length, encoding: dec.encoding, bom: dec.bom > 0, encodingNote, dialect, header, columns: expected, records,
    lines: lastRec ? lastRec.endLine : 0, endings, finalNewline, findings,
    facts: { nullTokens, multiline, backslashEscapes: backslash, longestField, malformed },
  };
  return { report, text, dialect, hasHeader: !!hasHeader };

  function detailOf(id: RuleId, a: Acc): string {
    const n = (k: number, word: string) => `${k.toLocaleString('en-US')} ${word}${k === 1 ? '' : 's'}`;
    const byCol = () => [...a.cols].map(([c, k]) => `${c}: ${k.toLocaleString('en-US')}`).join(', ');
    const notes = () => [...a.notes].map(([t, k]) => `${t}: ${k.toLocaleString('en-US')}`).join(', ');
    switch (id) {
      case 'CSV-001': return `${n(a.count, 'record')} (${notes()}); expected ${expected} fields.`;
      case 'CSV-003': return `${n(a.count, 'record')} with more fields than the header and no quote problems.`;
      case 'CSV-002': return a.status === 'confirmed' ? 'A quote opens and never closes before the end of the file.' : `${n(a.count, 'record')} with a quoted value that holds what look like whole records.`;
      case 'CSV-004': return `${n(a.count, 'record')} ${a.count === 1 ? 'spans' : 'span'} more than one line.`;
      case 'CSV-005': return dec.invalid ? (encodingNote ?? '') : `${n(a.count, 'record')} contain � or text that looks decoded twice (like Ã© for é).`;
      case 'CSV-006': return `UTF-${dec.encoding === 'utf-8' ? '8' : '16'} byte order mark (${dec.bom} bytes).`;
      case 'CSV-007': return `CRLF: ${endings.crlf.toLocaleString('en-US')}, LF: ${endings.lf.toLocaleString('en-US')}, CR: ${endings.cr.toLocaleString('en-US')}.`;
      case 'CSV-008': return `${byCol()} (${notes()}).`;
      case 'CSV-009': return `${a.cols.size} unnamed (${[...a.cols.keys()].join(', ')}).`;
      case 'CSV-012': return `${n(a.count, 'blank record')} (${notes()}).`;
      case 'CSV-015': return `${n(a.count, 'record')} equal to the header.`;
      case 'CSV-016': return `${notes()}.`;
      case 'CSV-017': return 'No line break at the end, and the last record is incomplete.';
      case 'CSV-014': return `Columns using 2+ forms: ${[...a.cols.keys()].join(', ')}.`;
      case 'CSV-019': return `In ${[...a.cols.keys()].join(', ')}.${a.notes.size ? ' Slash dates whose day/month order no value proves.' : ''}`;
      default: return `${n(a.count, 'value')} (${byCol()}).`;
    }
  }
}
