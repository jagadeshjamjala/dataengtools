// Exports: rule ids, column names, counts and row numbers. Never cell values (examples, top values, min/max). Pure.
import type { Report } from './analyze';
import { describe } from './rules';
import { finish, findingsJson } from '../../../lib/findings';

const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
const pct = (n: number, d: number) => (d ? `${((n / d) * 100).toFixed(1)}%` : '0%');

export const scopeLine = (r: Report) =>
  r.rows < r.totalRows ? `Sample: the first ${r.rows.toLocaleString('en-US')} of ${r.totalRows.toLocaleString('en-US')} rows were analysed; counts cover the sample only.` : `All ${r.rows.toLocaleString('en-US')} rows analysed.`;

export function toMarkdown(r: Report): string {
  const out = [`# Data quality: ${cell(r.name)}`, '', `${r.columns} columns. ${scopeLine(r)}`];
  if (r.baseline) out.push(`Baseline: ${cell(r.baseline.name)} (${r.baseline.rows} rows).`);
  if (r.related.length) out.push(`Related files: ${r.related.map((x) => `${cell(x.name)} (${x.rows} rows)`).join(', ')}.`);
  if (r.malformed) out.push(`${r.malformed} record(s) with the wrong number of fields were skipped (CSV Autopsy explains them).`);
  out.push('', 'These are observations about the data, not failures of your business rules.', '', '## Findings', '');
  if (!r.findings.length) out.push('None of the checks found anything.');
  else {
    out.push('| Rule | Severity | Status | Columns | Count | Detail |', '|---|---|---|---|---|---|');
    for (const f of r.findings) out.push(`| ${f.rule} ${f.title} | ${f.severity} | ${f.status} | ${cell(f.columns.join(', '))} | ${f.count} | ${cell(f.detail)}${f.rows.length ? ` Rows: ${f.rows.join(', ')}${f.count > f.rows.length ? ', …' : ''}.` : ''} |`);
  }
  if (r.rules.length) {
    const sc = r.score;
    out.push('', '## Your rules', '', sc.score === null ? 'No rule could be evaluated.' : `Score ${sc.score.toFixed(1)} / 100 over ${sc.evaluated} of ${sc.total} rules (coverage: weight ${sc.evaluatedWeight} of ${sc.totalWeight}). A score is not a guarantee that the data can be trusted.`, '');
    if (sc.criticalFailures.length) out.push(`Critical failures: ${sc.criticalFailures.map((x) => cell(describe(x.rule))).join('; ')}.`, '');
    out.push('| Rule | Weight | Critical | Result |', '|---|---|---|---|');
    for (const x of r.rules) out.push(`| ${cell(describe(x.rule))} | ${x.rule.weight} | ${x.rule.critical ? 'yes' : ''} | ${x.evaluated ? `${x.failed} of ${x.checked} rows fail${x.rows.length ? ` (rows ${x.rows.join(', ')}${x.failed > x.rows.length ? ', …' : ''})` : ''}` : `not evaluated: ${cell(x.reason ?? '')}`} |`);
  }
  out.push('', '## Columns', '', '| Column | Type | Empty | Distinct |', '|---|---|---|---|');
  for (const p of r.profiles) out.push(`| ${cell(p.name)} | ${p.kind} | ${pct(p.nulls, p.rows)} | ${p.distinct} |`);
  out.push('', '## Not evaluated', '', ...r.notEvaluated.map((n) => `- ${n.rule} ${n.title}: ${n.why}.`));
  return out.join('\n') + '\n';
}

/** Observations (DQ rules), the user's rules (failures are confirmed) and checks that could not run. */
export function toFindings(r: Report) {
  const limitations = r.rows < r.totalRows ? [scopeLine(r)] : undefined;
  return finish('data-quality', [
    ...r.findings.map((f) => ({
      ruleId: f.rule, severity: f.severity, status: f.status === 'suspected' ? 'suspected' as const : 'confirmed' as const, title: f.title,
      description: `${f.detail} ${f.why}`, datasetId: r.name, column: f.columns.length === 1 ? f.columns[0] : undefined, affectedRecordCount: f.count,
      evidence: [{ rows: f.rows, count: f.count }], recommendations: [f.fix], limitations,
    })),
    ...r.rules.map((x) => ({
      ruleId: x.rule.kind, severity: x.rule.critical ? 'critical' as const : 'high' as const, title: describe(x.rule), datasetId: r.name, column: x.rule.column,
      ...(x.evaluated
        ? { status: 'confirmed' as const, description: `${x.failed} of ${x.checked} rows fail.`, affectedRecordCount: x.failed, evidence: [{ rows: x.rows, count: x.failed, checked: x.checked }] }
        : { status: 'not_evaluated' as const, description: `Not evaluated: ${x.reason ?? ''}`, evidence: [] }),
      recommendations: [], limitations,
    })).filter((f) => f.status === 'not_evaluated' || f.affectedRecordCount),
    ...r.notEvaluated.map((n) => ({ ruleId: n.rule, severity: 'info' as const, status: 'not_evaluated' as const, title: n.title, description: `Not evaluated: ${n.why}.`, datasetId: r.name, evidence: [], recommendations: [] })),
  ]);
}

export function toJson(r: Report): string {
  return findingsJson('data-quality', toFindings(r), {
    name: r.name, rows: r.rows, totalRows: r.totalRows, malformed: r.malformed, columns: r.columns,
    profiles: r.profiles.map((p) => ({ name: p.name, kind: p.kind, rows: p.rows, nulls: p.nulls, distinct: p.distinct, singletons: p.singletons })),
    baseline: r.baseline, related: r.related,
    score: { ...r.score, criticalFailures: r.score.criticalFailures.map((x) => x.rule.id) },
  });
}
