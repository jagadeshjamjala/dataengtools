// Markdown report: rules, lines, the edge case and row counts. Never the query text (it stays on screen). Pure.
import { broken, type Investigation, type Result, type Verdict } from './investigate';
import { RULES } from './rules';
import { finish, findingsJson } from '../../../lib/findings';

const count = (r?: Result) => (!r ? '' : 'error' in r ? `error: ${r.error}` : `${r.rows.length} row${r.rows.length === 1 ? '' : 's'}`);
const names = (v: Verdict[]) => v.filter((x) => broken([x])).map((x) => x.label).join('; ');
const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');

export function toMarkdown(x: Exclude<Investigation, { error: string }>): string {
  const out = ['# SQL edge cases', '', `Base data: ${count(x.base)}.`];
  const rules = x.checks.length + (x.reference ? 1 : 0);
  if (rules) {
    out.push('', '## Assertions', '');
    for (const c of x.checks) out.push(`- ${c.label}${c.error ? ` (not run: ${c.error})` : ''}`);
    if (x.reference) out.push(`- ${x.ordered ? 'same rows, in the same order, as the reference query' : 'same rows as the reference query'}`);
    const bad = x.cases.filter((c) => broken(c.verdicts));
    out.push('', broken(x.baseVerdicts) ? `**Incorrect on the base data:** ${names(x.baseVerdicts)}.` : 'The base data passes every assertion.',
      `${bad.length} of ${x.cases.filter((c) => c.verdicts).length} edge cases break an assertion.`);
  }
  out.push('', '| Risk | Line | What | Edge case | Result |', '|---|---|---|---|---|');
  for (const c of x.cases) out.push(`| ${c.risk.rule} ${c.risk.title} (${c.risk.severity}) | ${c.risk.line ?? ''} | ${cell(c.risk.detail)} | ${cell(c.change ?? 'explanation only')} | ${c.result ? `${count(c.result)}${c.changed ? ', changed' : ', same as base'}${broken(c.verdicts) ? `; **breaks:** ${cell(names(c.verdicts!))}` : ''}` : ''} |`);
  const found = new Set(x.cases.map((c) => c.risk.rule));
  out.push('', `Not found in this query: ${RULES.filter((r) => !found.has(r.id)).map((r) => r.id).join(', ') || 'none'}.`);
  if (x.unsupported.length) out.push('', `Not supported here: ${x.unsupported.join('; ')}.`);
  out.push('', 'A changed result is not a bug by itself: only an assertion or a reference query can say the query is wrong.');
  return out.join('\n') + '\n';
}

/** A risk is "suspected" until an assertion or the reference query fails on its edge case; then it is "confirmed". No query text. */
export const toFindings = (x: Exclude<Investigation, { error: string }>) =>
  finish('sql-edge-cases', [
    ...(broken(x.baseVerdicts) ? [{ ruleId: 'base-data', severity: 'high' as const, status: 'confirmed' as const, title: 'Incorrect on the base data', description: `Breaks: ${names(x.baseVerdicts)}.`, evidence: [], recommendations: [] }] : []),
    ...x.cases.map((c) => ({
      ruleId: c.risk.rule, severity: c.risk.severity, status: broken(c.verdicts) ? 'confirmed' as const : 'suspected' as const, title: c.risk.title,
      description: `${c.risk.detail} ${c.risk.why}${c.change ? ` Edge case: ${c.change}.` : ''}${c.result ? ` Result: ${count(c.result)}${c.changed ? ', changed from the base data' : ', same as the base data'}${broken(c.verdicts) ? `; breaks: ${names(c.verdicts!)}` : ''}.` : ''}`,
      evidence: c.risk.line ? [{ line: c.risk.line }] : [], recommendations: [c.risk.fix],
      limitations: x.unsupported.length ? x.unsupported : undefined,
    })),
  ]);

export const toJson = (x: Exclude<Investigation, { error: string }>) => findingsJson('sql-edge-cases', toFindings(x), { base: count(x.base), assertions: x.checks.map((c) => c.label) });
