// Markdown report: rules, lines, the edge case and row counts. Never the query text (it stays on screen). Pure.
import type { Investigation, Result } from './investigate';
import { RULES } from './rules';

const count = (r?: Result) => (!r ? '' : 'error' in r ? `error: ${r.error}` : `${r.rows.length} row${r.rows.length === 1 ? '' : 's'}`);
const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');

export function toMarkdown(x: Exclude<Investigation, { error: string }>): string {
  const out = ['# SQL edge cases', '', `Base data: ${count(x.base)}.`, '', '| Risk | Line | What | Edge case | Result |', '|---|---|---|---|---|'];
  for (const c of x.cases) out.push(`| ${c.risk.rule} ${c.risk.title} (${c.risk.severity}) | ${c.risk.line ?? ''} | ${cell(c.risk.detail)} | ${cell(c.change ?? 'explanation only')} | ${c.result ? `${count(c.result)}${c.changed ? ', changed' : ', same as base'}` : ''} |`);
  const found = new Set(x.cases.map((c) => c.risk.rule));
  out.push('', `Not found in this query: ${RULES.filter((r) => !found.has(r.id)).map((r) => r.id).join(', ') || 'none'}.`);
  if (x.unsupported.length) out.push('', `Not supported here: ${x.unsupported.join('; ')}.`);
  out.push('', 'A changed result is not a bug by itself: only a rule you state (an expected result) can say the query is wrong.');
  return out.join('\n') + '\n';
}
