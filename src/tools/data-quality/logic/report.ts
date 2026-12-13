// Exports: rule ids, column names, counts and row numbers. Never cell values (examples, top values, min/max). Pure.
import type { Report } from './analyze';

const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
const pct = (n: number, d: number) => (d ? `${((n / d) * 100).toFixed(1)}%` : '0%');

export const scopeLine = (r: Report) =>
  r.rows < r.totalRows ? `Sample: the first ${r.rows.toLocaleString('en-US')} of ${r.totalRows.toLocaleString('en-US')} rows were analysed; counts cover the sample only.` : `All ${r.rows.toLocaleString('en-US')} rows analysed.`;

export function toMarkdown(r: Report): string {
  const out = [`# Data quality: ${cell(r.name)}`, '', `${r.columns} columns. ${scopeLine(r)}`];
  if (r.malformed) out.push(`${r.malformed} record(s) with the wrong number of fields were skipped (CSV Autopsy explains them).`);
  out.push('', 'These are observations about the data, not failures of your business rules.', '', '## Findings', '');
  if (!r.findings.length) out.push('None of the checks found anything.');
  else {
    out.push('| Rule | Severity | Status | Columns | Count | Detail |', '|---|---|---|---|---|---|');
    for (const f of r.findings) out.push(`| ${f.rule} ${f.title} | ${f.severity} | ${f.status} | ${cell(f.columns.join(', '))} | ${f.count} | ${cell(f.detail)}${f.rows.length ? ` Rows: ${f.rows.join(', ')}${f.count > f.rows.length ? ', …' : ''}.` : ''} |`);
  }
  out.push('', '## Columns', '', '| Column | Type | Empty | Distinct |', '|---|---|---|---|');
  for (const p of r.profiles) out.push(`| ${cell(p.name)} | ${p.kind} | ${pct(p.nulls, p.rows)} | ${p.distinct} |`);
  out.push('', '## Not evaluated', '', ...r.notEvaluated.map((n) => `- ${n.rule} ${n.title}: ${n.why}.`));
  return out.join('\n') + '\n';
}

export function toJson(r: Report): string {
  return JSON.stringify({
    name: r.name, rows: r.rows, totalRows: r.totalRows, malformed: r.malformed, columns: r.columns,
    findings: r.findings.map(({ examples: _e, ...f }) => f),
    profiles: r.profiles.map((p) => ({ name: p.name, kind: p.kind, rows: p.rows, nulls: p.nulls, distinct: p.distinct, singletons: p.singletons })),
    notEvaluated: r.notEvaluated,
  }, null, 2);
}
