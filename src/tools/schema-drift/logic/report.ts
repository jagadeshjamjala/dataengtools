// Shareable exports: schema names, types and counts, never data values. Pure.
import type { Diff } from './diff';
import { FORMAT_NAME } from './read';
import type { Schema } from './model';
import { finish, findingsJson } from '../../../lib/findings';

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

const COMPAT_TEXT = { ok: 'works', check: 'needs checking', breaks: 'breaks' } as const;

/** Each change is certain (the two schemas show it); whether it hurts is "suspected" when it depends on the data or the type is unknown. */
export const toFindings = (d: Diff, base: Schema, inc: Schema) =>
  finish('schema-drift', [
    ...d.changes.map((c) => ({
      ruleId: c.what, title: `${c.path}: ${c.what}`, column: c.column,
      severity: c.risk === 'depends' ? 'medium' as const : c.risk,
      status: c.risk === 'depends' || c.status === 'unknown' ? 'suspected' as const : 'confirmed' as const,
      description: `Before: ${c.before ?? '(none)'}. After: ${c.after ?? '(none)'}. ${c.why} Old reader on new data: ${COMPAT_TEXT[c.oldReadsNew]}; new schema on old data: ${COMPAT_TEXT[c.newReadsOld]}.`,
      datasetId: inc.name, evidence: [], recommendations: [],
    })),
    ...d.dataChecks.filter((x) => x.count > 0).map((x) => ({
      ruleId: 'data-check', title: `${x.path}: ${x.count} values ${x.what}`, column: x.path, severity: 'high' as const, status: 'confirmed' as const,
      description: `${x.count} of ${x.checked} values ${x.what}.`, datasetId: d.dataSide === 'baseline' ? base.name : inc.name, affectedRecordCount: x.count,
      evidence: [{ rows: x.rows, count: x.count, checked: x.checked }], recommendations: [],
    })),
  ]);

export const toJson = (d: Diff, base: Schema, inc: Schema) =>
  findingsJson('schema-drift', toFindings(d, base, inc), { baseline: { name: base.name, format: base.format }, incoming: { name: inc.name, format: inc.format }, ...d });
