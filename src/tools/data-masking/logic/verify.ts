// Compares the original and masked files and says what was preserved, changed or failed, or couldn't be evaluated.
// Counts and percentages only: no original or masked value is ever put in a check. Pure.
import { sensitiveColumn } from '../../data-quality/logic/sensitive';
import type { Cell, Table } from '../../mismatch/logic/types';
import type { Config, Preserve } from './mask';
import { familyOf, isIsoDate, isNumber } from './methods';

export type Status = 'preserved' | 'changed' | 'failed' | 'not evaluated';
export type Check = { check: Preserve | 'residual'; where: string; status: Status; detail: string };

const present = (v: Cell): v is string => v !== null && v !== '';
const counts = (col: Cell[]) => { const m = new Map<string, number>(); for (const v of col) if (present(v)) m.set(v, (m.get(v) ?? 0) + 1); return m; };
const profile = (col: Cell[]) => [...counts(col).values()].sort((a, b) => a - b).join(',');
const pct = (a: number, b: number) => (a === 0 ? (b === 0 ? '0%' : 'from 0') : `${(((b - a) / Math.abs(a)) * 100).toFixed(1)}%`);
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : 0; };
const dayNo = (v: string) => Date.UTC(+v.slice(0, 4), +v.slice(5, 7) - 1, +v.slice(8, 10)) / 86400000;

export function verify(orig: Table[], masked: Table[], config: Config, malformed: number[] = []): Check[] {
  const out: Check[] = [];
  const asked = new Set(config.preserve);
  // A difference is "failed" when the user asked to keep that property, otherwise "changed".
  const diff = (p: Preserve) => (asked.has(p) ? 'failed' : 'changed');
  const push = (check: Check['check'], where: string, ok: boolean | null, detail: string) =>
    out.push({ check, where, status: ok === null ? 'not evaluated' : ok ? 'preserved' : diff(check as Preserve), detail });

  orig.forEach((t, f) => {
    const m = masked[f];
    const bad = malformed[f] ?? 0;
    // Rows lost on reading always fail: the masked file would silently be missing them.
    if (bad) out.push({ check: 'rows', where: t.name, status: 'failed', detail: `${bad} malformed row${bad > 1 ? 's were' : ' was'} skipped when reading and ${bad > 1 ? 'are' : 'is'} not in the masked file.` });
    else push('rows', t.name, m.rows === t.rows, `${m.rows} rows.`);
    const col = (tb: Table, c: string) => tb.data[tb.columns.indexOf(c)];
    for (const c of t.columns) {
      const where = `${t.name}.${c}`;
      const a = col(t, c);
      if (!m.columns.includes(c)) { push('nulls', where, null, 'column dropped.'); continue; }
      const b = col(m, c);
      const rule = config.files[f]?.columns[c];
      const nullsMoved = a.reduce((n, v, i) => n + (present(v) !== present(b[i]) ? 1 : 0), 0);
      push('nulls', where, nullsMoved === 0, nullsMoved ? `${nullsMoved} row${nullsMoved > 1 ? 's' : ''} changed between empty and filled.` : 'same rows empty.');
      const ac = counts(a), bc = counts(b);
      push('duplicates', where, profile(a) === profile(b), `${ac.size} distinct before, ${bc.size} after.`);
      const aVals = [...ac.values()];
      const isKey = rule?.category === 'identifier' || config.relationships.some((r) => r.parent.file === f && r.parent.column === c);
      if (isKey && aVals.length > 1 && aVals.every((n) => n === 1)) push('keys', where, [...bc.values()].every((n) => n === 1) && bc.size === ac.size, bc.size === ac.size ? 'still unique.' : `${ac.size - bc.size} value${ac.size - bc.size > 1 ? 's' : ''} now repeat.`);
      const fa = familyOf(a), fb = familyOf(b);
      push('types', where, fa === fb, fa === fb ? `${fa}.` : `${fa} → ${fb}.`);
      if (fa === 'text') {
        const moved = a.reduce((n, v, i) => n + (present(v) && present(b[i]) && v.length !== b[i]!.length ? 1 : 0), 0);
        push('length', where, moved === 0, moved ? `${moved} value${moved > 1 ? 's' : ''} changed length.` : 'same lengths.');
      }
      if (fa === 'number') {
        const xa = a.filter(present).filter(isNumber).map(Number), xb = b.filter(present).filter(isNumber).map(Number);
        const meanA = xa.reduce((s, x) => s + x, 0) / (xa.length || 1), meanB = xb.reduce((s, x) => s + x, 0) / (xb.length || 1);
        const same = xa.length === xb.length && xa.slice().sort((p, q) => p - q).every((x, i) => x === xb.slice().sort((p, q) => p - q)[i]);
        push('distribution', where, fb !== 'number' ? false : same, fb !== 'number' ? 'no longer numbers.' : same ? 'same values.' : `mean ${pct(meanA, meanB)}, median ${pct(median(xa), median(xb))}.`);
      }
      if (fa === 'number' || fa === 'date') {
        const key = (v: Cell) => (!present(v) ? null : fa === 'number' ? (isNumber(v) ? Number(v) : null) : isIsoDate(v) ? v : null);
        let flips = 0, pairs = 0;
        const idx = a.map((_, i) => i).filter((i) => key(a[i]) !== null && key(b[i]) !== null);
        const sorted = [...idx].sort((i, j) => (key(a[i])! < key(a[j])! ? -1 : key(a[i])! > key(a[j])! ? 1 : 0));
        for (let s = 1; s < sorted.length; s++) {
          const pa = key(a[sorted[s - 1]])!, pb = key(a[sorted[s]])!, qa = key(b[sorted[s - 1]])!, qb = key(b[sorted[s]])!;
          pairs++;
          if ((pa < pb && !(qa < qb)) || (pa === pb && qa !== qb)) flips++;
        }
        if (fb !== fa) push('order', where, false, `no longer ${fa === 'number' ? 'numbers' : 'dates'}.`);
        else push('order', where, idx.length < 2 ? null : flips === 0, idx.length < 2 ? 'too few values.' : flips ? `${flips} of ${pairs} neighbouring pairs changed order.` : 'same order.');
      }
      // Residual sensitivity: a kept column that still looks sensitive, or an original value of a masked text column
      // still present anywhere in the masked file.
      if (rule?.method === 'keep') {
        const s = sensitiveColumn(c, b.filter(present));
        if (s) out.push({ check: 'residual', where, status: 'changed', detail: `kept as is, and looks like ${s.category} (by ${s.by}): check it.` });
      } else if (rule && ['redact', 'partial', 'synthetic', 'token', 'hmac', 'email', 'null'].includes(rule.method)) {
        const originals = new Set([...ac.keys()].filter((v) => v.length >= 4));
        let leaks = 0;
        for (let j = 0; j < m.columns.length && originals.size; j++) for (const v of m.data[j]) if (present(v) && originals.has(v)) leaks++;
        out.push({ check: 'residual', where, status: leaks ? 'failed' : 'preserved', detail: leaks ? `${leaks} masked cell${leaks > 1 ? 's' : ''} still hold an original value of this column.` : 'no original value of this column left in the file.' });
      }
    }
    // Date intervals: between each pair of date columns, row by row.
    const dates = t.columns.filter((c) => familyOf(col(t, c)) === 'date');
    for (let i = 0; i < dates.length; i++) for (let j = i + 1; j < dates.length; j++) {
      const where = `${t.name}.${dates[i]} → ${dates[j]}`;
      if (!m.columns.includes(dates[i]) || !m.columns.includes(dates[j])) { push('intervals', where, null, 'a column was dropped.'); continue; }
      const [a1, a2, b1, b2] = [col(t, dates[i]), col(t, dates[j]), col(m, dates[i]), col(m, dates[j])];
      let moved = 0, n = 0;
      for (let r = 0; r < t.rows; r++) {
        if (![a1[r], a2[r]].every((v) => present(v) && isIsoDate(v))) continue;
        n++;
        if (![b1[r], b2[r]].every((v) => present(v) && isIsoDate(v)) || dayNo(a2[r]!) - dayNo(a1[r]!) !== dayNo(b2[r]!) - dayNo(b1[r]!)) moved++;
      }
      push('intervals', where, n ? moved === 0 : null, !n ? 'no rows with both dates.' : moved ? `${moved} of ${n} intervals changed.` : `${n} intervals the same.`);
    }
  });

  // Relationships: orphans and join counts, before and after.
  for (const r of config.relationships) {
    const where = `${orig[r.child.file].name}.${r.child.column} → ${orig[r.parent.file].name}.${r.parent.column}`;
    const get = (ts: Table[], c: { file: number; column: string }) => { const t = ts[c.file]; const j = t.columns.indexOf(c.column); return j < 0 ? null : t.data[j]; };
    const [ca, pa, cb, pb] = [get(orig, r.child), get(orig, r.parent), get(masked, r.child), get(masked, r.parent)];
    if (!ca || !pa || !cb || !pb) { push('foreign keys', where, null, 'a column was dropped.'); push('join counts', where, null, 'a column was dropped.'); continue; }
    const stats = (child: Cell[], parent: Cell[]) => {
      const pc = counts(parent);
      let orphans = 0, joins = 0;
      for (const v of child) if (present(v)) { const n = pc.get(v) ?? 0; if (!n) orphans++; joins += n; }
      return { orphans, joins };
    };
    const before = stats(ca, pa), after = stats(cb, pb);
    push('foreign keys', where, after.orphans === before.orphans, `${before.orphans} orphan${before.orphans === 1 ? '' : 's'} before, ${after.orphans} after.`);
    push('join counts', where, after.joins === before.joins, `${before.joins} joined rows before, ${after.joins} after.`);
  }
  return out;
}

export const STATUS_ORDER: Status[] = ['failed', 'changed', 'preserved', 'not evaluated'];
