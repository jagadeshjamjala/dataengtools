// Shareable exports: schema names, types and counts, never data values. Pure.
import type { Diff } from './diff';
import { FORMAT_NAME } from './read';
import type { Schema } from './model';

const COMPAT = { ok: 'works', check: 'check', breaks: 'breaks' } as const;

export function summary(d: Diff) {
  const count = (k: 'oldReadsNew' | 'newReadsOld', v: 'breaks' | 'check') => d.changes.filter((c) => c[k] === v).length;
  return {
    high: d.changes.filter((c) => c.risk === 'high').length,
    oldBreaks: count('oldReadsNew', 'breaks'), oldCheck: count('oldReadsNew', 'check'),
    newBreaks: count('newReadsOld', 'breaks'), newCheck: count('newReadsOld', 'check'),
    loss: d.dataChecks.filter((x) => x.count > 0).length,
  };
}

export function toMarkdown(d: Diff, base: Schema, inc: Schema): string {
  const s = summary(d);
  const out = [
    '## Schema drift',
    '',
    `Baseline: ${base.name} (${FORMAT_NAME[base.format]}) → incoming: ${inc.name} (${FORMAT_NAME[inc.format]}). Columns matched by ${d.mapping}.`,
    '',
    `- ${d.changes.length} change(s), ${s.high} high risk; ${d.unchanged} field(s) unchanged`,
    `- Old readers on new data: ${s.oldBreaks} break, ${s.oldCheck} to check`,
    `- New schema on old data: ${s.newBreaks} break, ${s.newCheck} to check`,
    '',
    '| Field | Change | Risk | Before | After | Old reader / new data | New reader / old data |',
    '|---|---|---|---|---|---|---|',
    ...d.changes.map((c) => `| ${[c.path, c.what, c.risk, c.before ?? '', c.after ?? '', COMPAT[c.oldReadsNew], COMPAT[c.newReadsOld]].map((x) => x.replace(/\|/g, '\\|').replace(/\n/g, ' ')).join(' | ')} |`),
  ];
  if (d.dataSide) {
    out.push('', `### ${d.dataSide === 'incoming' ? 'Incoming data against the baseline schema' : 'Baseline data against the incoming schema'}`, '');
    const bad = d.dataChecks.filter((x) => x.count > 0);
    out.push(...(bad.length ? bad.map((x) => `- ${x.path}: ${x.count.toLocaleString('en-US')} of ${x.checked.toLocaleString('en-US')} values ${x.what} (rows ${x.rows.join(', ')}${x.count > x.rows.length ? ', …' : ''})`) : ['- Every value fits the declared types and NOT NULLs.']));
  }
  out.push('', '_Schema names and counts only; no data values._');
  return out.join('\n');
}

export const toJson = (d: Diff, base: Schema, inc: Schema) =>
  JSON.stringify({ tool: 'schema-drift', baseline: { name: base.name, format: base.format }, incoming: { name: inc.name, format: inc.format }, ...d }, null, 2);
