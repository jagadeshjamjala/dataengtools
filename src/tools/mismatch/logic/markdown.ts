import { summarize, type Report } from './compare';

/** Counts and sentences only, no row values: safe to paste into a ticket. */
export function toMarkdown(r: Report, nameA: string, nameB: string): string {
  const lines = [`### Why don't they match? ${nameA} vs ${nameB}`, ''];
  lines.push(`- Rows: ${r.rows.a} in A, ${r.rows.b} in B; ${r.matched} keys matched once on both sides.`);
  if (r.schema.onlyA.length || r.schema.onlyB.length) lines.push(`- Columns only in A: ${r.schema.onlyA.join(', ') || 'none'}; only in B: ${r.schema.onlyB.join(', ') || 'none'}.`);
  if (r.duplicates.a.keys || r.duplicates.b.keys) lines.push(`- Duplicate keys: ${r.duplicates.a.keys} in A, ${r.duplicates.b.keys} in B (left out of value comparison).`);
  lines.push(`- Keys only in A: ${r.orphans.onlyA}; only in B: ${r.orphans.onlyB}.`);
  for (const f of r.orphans.keyFixes) lines.push(`- ${f.count} keys match only after normalizing (${f.reason}).`);
  for (const c of r.columns) lines.push(`- ${summarize(c)}`);
  if (!r.columns.length) lines.push('- All compared values are identical for matched keys.');
  return lines.join('\n') + '\n';
}
