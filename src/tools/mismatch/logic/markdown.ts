import { summarize, summarizeTotal, type Report } from './compare';
import { typeSentence } from './sentences';

/** Counts and sentences only, no row values: safe to paste into a ticket. */
export function toMarkdown(r: Report, nameA: string, nameB: string): string {
  return [`### File differences: ${nameA} vs ${nameB}`, '', ...body(r)].join('\n') + '\n';
}

function body(r: Report): string[] {
  const lines: string[] = [];
  lines.push(`- Rows: ${r.rows.a} in A, ${r.rows.b} in B; ${r.matched} ${r.matched === 1 ? 'key' : 'keys'} matched once on both sides.`);
  if (r.schema.onlyA.length || r.schema.onlyB.length) lines.push(`- Columns only in A: ${r.schema.onlyA.join(', ') || 'none'}; only in B: ${r.schema.onlyB.join(', ') || 'none'}.`);
  if (r.duplicates.a.keys || r.duplicates.b.keys) lines.push(`- Duplicate keys: ${r.duplicates.a.keys} in A, ${r.duplicates.b.keys} in B (left out of value comparison).`);
  lines.push(`- Keys only in A: ${r.orphans.onlyA}; only in B: ${r.orphans.onlyB}.`);
  for (const f of r.orphans.keyFixes) lines.push(`- ${f.count} keys match only after normalizing (${f.reason}).`);
  for (const t of r.types) lines.push(`- ${typeSentence(t)}`);
  for (const t of r.totals) lines.push(`- ${summarizeTotal(t)}`);
  for (const c of r.columns) lines.push(`- ${summarize(c)}`);
  for (const p of r.profiles) for (const s of p.shifts) lines.push(`- Check ${p.a === p.b ? p.a : `${p.a} / ${p.b}`}: ${s}`);
  if (!r.columns.length) lines.push('- All compared values are identical for matched keys.');
  for (const n of r.nested) {
    lines.push(`- **${n.a}**: compared item by item, matched on ${n.itemKey === '#' ? 'position in the list' : n.itemKey}.`);
    lines.push(...body(n.report).map((l) => `  ${l}`));
  }
  return lines;
}
