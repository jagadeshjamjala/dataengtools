// Repairs only what the user chose, counts every change, and quarantines records it can't trust. Pure.
import type { Autopsy } from './analyze';
import { scan, type Rec } from './scan';
import { cleanInvisible, NULL_TOKENS } from './values';

export type RepairOptions = {
  lineEnding: 'lf' | 'crlf';
  trim: number[]; // column indexes to trim
  nullColumns: number[]; // columns where the null tokens below become empty
  nullTokens: string[];
  uniqueHeaders: boolean;
  invisible: boolean;
  repeatedHeaders: boolean; // quarantine records equal to the header
};

export type Repaired = { csv: string; quarantine: string; changes: { what: string; count: number }[]; kept: number; quarantined: number; preview: string[][] };

/** Standard CSV quoting: quote a value holding the delimiter, a quote or a line break; double inner quotes. */
export const csvField = (v: string, delimiter: string) => (v.includes(delimiter) || /["\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

export function uniqueNames(names: string[]): { names: string[]; renamed: number } {
  const used = new Set<string>();
  let renamed = 0;
  const out = names.map((raw, j) => {
    let name = raw.trim() === '' ? `column_${j + 1}` : raw;
    if (used.has(name.toLowerCase()) || name !== raw) {
      renamed++;
      const base = name;
      for (let k = 2; used.has(name.toLowerCase()); k++) name = `${base}_${k}`;
    }
    used.add(name.toLowerCase());
    return name;
  });
  return { names: out, renamed };
}

export function repair(a: Autopsy, o: RepairOptions): Repaired {
  const { report, text, dialect, hasHeader } = a;
  const eol = o.lineEnding === 'crlf' ? '\r\n' : '\n';
  const expected = report.columns;
  const header = report.header;
  const out: string[] = [];
  const quarantine: string[] = [['line', 'reason', 'record'].join(',')];
  const preview: string[][] = [];
  const n = { trimmed: 0, nulls: 0, invisible: 0, blank: 0, quarantined: 0, kept: 0 };
  const trim = new Set(o.trim);
  const nullCols = new Set(o.nullColumns);
  const tokens = new Set(o.nullTokens.filter((t) => NULL_TOKENS.has(t)));
  let renamed = 0;
  let first = true;

  const emit = (fields: string[]) => {
    out.push(fields.map((f) => csvField(f, dialect.delimiter)).join(dialect.delimiter));
    if (preview.length < 10) preview.push(fields);
  };
  const toQuarantine = (r: Rec, reason: string) => {
    n.quarantined++;
    quarantine.push([String(r.line), reason, text.slice(r.start, r.end)].map((f) => csvField(f, ',')).join(','));
  };

  scan(text, dialect, (r) => {
    if (first && hasHeader) {
      first = false;
      const u = o.uniqueHeaders ? uniqueNames(r.fields) : { names: r.fields, renamed: 0 };
      renamed = u.renamed;
      emit(u.names);
      return;
    }
    first = false;
    if (r.fields.every((f, i) => f === '' && !r.quoted[i])) return void n.blank++;
    if (r.fields.length !== expected) return toQuarantine(r, `${r.fields.length} fields, expected ${expected}`);
    const bad = r.problems.find((p) => p.kind !== 'bare-quote');
    if (bad) return toQuarantine(r, { 'unclosed-quote': 'quote never closes', 'text-after-quote': 'text after a closing quote', 'backslash-quote': '\\" escape read as a closing quote' }[bad.kind as 'unclosed-quote']);
    if (o.repeatedHeaders && header && r.fields.every((f, j) => f.trim().toLowerCase() === header[j].trim().toLowerCase())) return toQuarantine(r, 'repeated header');
    const fields = r.fields.map((v, j) => {
      let x = v;
      if (o.invisible) {
        const c = cleanInvisible(x);
        if (c !== x) { n.invisible++; x = c; }
      }
      if (trim.has(j)) {
        const t = x.replace(/^[ \t]+|[ \t]+$/g, '');
        if (t !== x) { n.trimmed++; x = t; }
      }
      if (nullCols.has(j) && x !== '' && !r.quoted[j] && tokens.has(x.trim())) { n.nulls++; x = ''; }
      return x;
    });
    n.kept++;
    emit(fields);
  });

  const changes = [
    { what: 'Byte order mark removed (output is UTF-8 without one)', count: report.bom ? 1 : 0 },
    { what: `Line endings written as ${o.lineEnding.toUpperCase()} (line breaks inside quoted values are kept)`, count: report.endings.cr + (o.lineEnding === 'lf' ? report.endings.crlf : report.endings.lf) },
    { what: 'Column names renamed to be unique', count: renamed },
    { what: 'Values with invisible characters cleaned', count: n.invisible },
    { what: 'Values trimmed', count: n.trimmed },
    { what: '"No value" tokens made empty', count: n.nulls },
    { what: 'Blank records removed', count: n.blank },
    { what: 'Records moved to the quarantine file', count: n.quarantined },
  ].filter((c) => c.count > 0);

  return { csv: out.length ? out.join(eol) + eol : '', quarantine: quarantine.join('\n') + '\n', changes, kept: n.kept, quarantined: n.quarantined, preview };
}
