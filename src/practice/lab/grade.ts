// Compares a submitted result with the expected one, and says what differs without giving the answer away. Pure.
export type Rows = { columns: string[]; rows: (string | null)[][] };
type Spec = { type: 'value' | 'resultSet'; tolerance: number };
type Verdict = { ok: true } | { ok: false; message: string };

const num = (v: string | null) => (v !== null && /^\s*-?\d+(\.\d+)?([eE][-+]?\d+)?\s*$/.test(v) ? Number(v) : null);
/** Numbers within the tolerance (plus float noise); anything else as exact text. */
const same = (a: string | null, b: string | null, tol: number) => {
  const x = num(a), y = num(b);
  return x !== null && y !== null ? Math.abs(x - y) <= tol + 1e-9 * Math.max(1, Math.abs(y)) : a === b;
};
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const show = (v: string | null) => (v === null ? 'NULL' : `'${v}'`);

export function compare(mine: Rows, expected: Rows, spec: Spec): Verdict {
  if (spec.type === 'value') {
    const a = mine.rows[0]?.[0] ?? null, b = expected.rows[0]?.[0] ?? null;
    if (!mine.rows.length) return { ok: false, message: 'Your query returned no rows; submit one row with the number in the first column.' };
    if (same(a, b, spec.tolerance)) return { ok: true };
    const x = num(a), y = num(b);
    if (x === null) return { ok: false, message: `The first cell of your result is ${show(a)}, not a number.` };
    return { ok: false, message: `Not the right number: yours is ${x > y! ? 'too high' : 'too low'}.` };
  }

  const width = expected.columns.length;
  if (mine.columns.length !== width) return { ok: false, message: `Your result has ${plural(mine.columns.length, 'column')}; expected ${width}.` };
  if (mine.rows.length !== expected.rows.length) return { ok: false, message: `Your result has ${plural(mine.rows.length, 'row')}; expected ${expected.rows.length}.` };

  // Rows are matched by their first column when it is a unique key in the expected result; otherwise as a multiset.
  const keys = expected.rows.map((r) => r[0]);
  if (new Set(keys).size === keys.length) {
    const byKey = new Map(mine.rows.map((r) => [r[0], r]));
    for (const e of expected.rows) {
      const m = byKey.get(e[0]);
      if (!m) return { ok: false, message: `There is no row for ${show(e[0])} in your result.` };
      for (let i = 1; i < width; i++) {
        if (same(m[i], e[i], spec.tolerance)) continue;
        const x = num(m[i]), y = num(e[i]);
        return { ok: false, message: x !== null && y !== null ? `Row ${show(e[0])} is off by ${Math.abs(x - y).toFixed(2)} in column ${i + 1}.` : `Row ${show(e[0])} has a different value in column ${i + 1}.` };
      }
    }
    return { ok: true };
  }
  const left = [...expected.rows];
  let unmatched = 0;
  for (const m of mine.rows) {
    const i = left.findIndex((e) => e.every((v, j) => same(m[j], v, spec.tolerance)));
    if (i < 0) unmatched++; else left.splice(i, 1);
  }
  return unmatched ? { ok: false, message: `${plural(unmatched, 'row')} of yours ${unmatched === 1 ? 'does' : 'do'} not match an expected row.` } : { ok: true };
}
