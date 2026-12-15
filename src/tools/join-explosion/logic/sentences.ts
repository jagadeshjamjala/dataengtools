import { RELATIONSHIP, type JoinReport } from './analyze';
import { fromUnits, groupDigits, toUnits } from './decimal';

const n = (x: number) => x.toLocaleString('en-US');
const signed = (x: string) => (x.startsWith('-') ? `−${groupDigits(x.slice(1))}` : `+${groupDigits(x)}`);
const pct = (x: number, of: number) => (of ? `${x >= 0 ? '+' : '−'}${Math.abs((x / of) * 100).toFixed(1)}%` : 'n/a');

/** The findings as plain sentences, most important first. Counts and column names only, never row values. */
export function sentences(r: JoinReport, leftName = 'the left table', rightName = 'the right table'): string[] {
  const out: string[] = [];
  const d = r.rows.after - r.rows.left;
  out.push(`The ${r.join === 'left' ? 'LEFT' : 'INNER'} JOIN turns ${n(r.rows.left)} rows of ${leftName} into ${n(r.rows.after)} (${d >= 0 ? '+' : '−'}${n(Math.abs(d))}, ${pct(d, r.rows.left)}).`);
  out.push(`${RELATIONSHIP[r.relationship].label}: ${RELATIONSHIP[r.relationship].meaning}`);
  if (r.fanOut.keys)
    out.push(`${n(r.fanOut.keys)} join key value${r.fanOut.keys > 1 ? 's appear' : ' appears'} more than once in ${rightName} (up to ${n(r.fanOut.maxRows)} rows each). They add ${n(r.fanOut.extra)} row${r.fanOut.extra === 1 ? '' : 's'}.`);
  if (r.grain?.kind === 'exact-duplicates')
    out.push(`The repeated rows in ${rightName} are exact duplicates: deduplicate it before joining.`);
  if (r.grain?.kind === 'varies') {
    const cols = r.grain.columns.slice(0, 3).map((c) => c.name);
    out.push(`Rows that share a key in ${rightName} differ in ${cols.join(', ')}${r.grain.columns.length > 3 ? ' and more' : ''}: it is at a finer grain than the join key (for example history or one row per type). Filter it to one row per key, or add the column that tells them apart to the join.`);
  }
  if (r.measure) {
    const x = r.measure;
    const delta = fromUnits(toUnits(x.after, x.scale)! - toUnits(x.before, x.scale)!, x.scale);
    const zero = (v: string) => toUnits(v, x.scale) === 0n;
    const parts = [!zero(x.fromDuplicates) && `${signed(x.fromDuplicates)} from duplicate keys`, !zero(x.fromUnmatched) && `${signed(x.fromUnmatched)} from rows the INNER JOIN drops`].filter(Boolean);
    out.push(`SUM(${x.column}): ${groupDigits(x.before)} before the join, ${groupDigits(x.after)} after (${signed(delta)}, ${pct(Number(delta), Number(x.before))})${parts.length ? `: ${parts.join(', ')}` : ''}.`);
  }
  if (r.unmatched.leftRows) {
    const nulls = r.unmatched.leftNullKey ? ` (${n(r.unmatched.leftNullKey)} with a NULL key, which never matches)` : '';
    out.push(`${n(r.unmatched.leftRows)} ${r.unmatched.leftRows > 1 ? 'rows' : 'row'} of ${leftName} ${r.unmatched.leftRows > 1 ? 'find' : 'finds'} no match${nulls}: ${r.join === 'left' ? 'kept with NULLs by the LEFT JOIN' : 'dropped by the INNER JOIN'}.`);
  }
  if (r.unmatched.fixableByNormalizing)
    out.push(`Check this: ${n(r.unmatched.fixableByNormalizing)} unmatched key${r.unmatched.fixableByNormalizing > 1 ? 's' : ''} would match after trimming spaces, ignoring case or stripping leading zeros.`);
  if (r.unmatched.rightKeys) out.push(`${n(r.unmatched.rightKeys)} key value${r.unmatched.rightKeys > 1 ? 's' : ''} in ${rightName} (${n(r.unmatched.rightRows)} rows) match nothing in ${leftName}.`);
  return out;
}

export function toMarkdown(r: JoinReport, leftName: string, rightName: string): string {
  return [`### Join check: ${leftName} ⋈ ${rightName}`, '', ...sentences(r, leftName, rightName).map((s) => `- ${s}`)].join('\n') + '\n';
}
