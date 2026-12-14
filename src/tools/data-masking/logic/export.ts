// Masked files (CSV or JSON, like the input), the configuration without the secret, and the verification report
// (names, counts and statuses: no values). Pure.
import type { Table } from '../../mismatch/logic/types';
import type { Config } from './mask';
import { familyOf, isNumber, METHOD_LABEL } from './methods';
import type { Check } from './verify';
import { finish, findingsJson } from '../../../lib/findings';

const csvCell = (v: string | null) => (v === null ? '' : v === '' || /[",\r\n]|^\s|\s$/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

export function toCsv(t: Table): string {
  const lines = [t.columns.map(csvCell).join(',')];
  for (let r = 0; r < t.rows; r++) lines.push(t.data.map((c) => csvCell(c[r])).join(','));
  return lines.join('\n') + '\n';
}

/** One object per row. Columns that hold only numbers are written as JSON numbers (their text kept exactly). */
export function toJson(t: Table): string {
  const numeric = t.data.map((c) => familyOf(c) === 'number');
  const rows: string[] = [];
  for (let r = 0; r < t.rows; r++) {
    rows.push(`{${t.columns.map((c, j) => { const v = t.data[j][r]; return `${JSON.stringify(c)}:${v === null ? 'null' : numeric[j] && isNumber(v) ? v : JSON.stringify(v)}`; }).join(',')}}`);
  }
  return `[\n${rows.join(',\n')}\n]\n`;
}

/** The configuration as JSON. Never holds the secret. */
export const configJson = (c: Config) => JSON.stringify({ tool: 'data-masking', version: 1, ...c }, null, 2) + '\n';

export function reportMarkdown(config: Config, checks: Check[], notes: string[]): string {
  const out = ['# Masking verification', '', `Profile: ${config.profile}. Preserving: ${config.preserve.join(', ') || 'nothing chosen'}.`, ''];
  const n = (s: Check['status']) => checks.filter((c) => c.status === s).length;
  out.push(`${n('failed')} failed, ${n('changed')} changed, ${n('preserved')} preserved, ${n('not evaluated')} not evaluated.`, '', '## Methods', '');
  for (const f of config.files) for (const [c, r] of Object.entries(f.columns)) out.push(`- ${f.name}.${c}: ${METHOD_LABEL[r.method]}${r.method !== 'keep' && r.method !== 'drop' ? ` (domain ${r.domain})` : ''}`);
  out.push('', '## Checks', '', '| Check | Where | Status | Detail |', '|---|---|---|---|');
  const cell = (s: string) => s.replace(/\|/g, '\\|');
  for (const c of checks) out.push(`| ${c.check} | ${cell(c.where)} | ${c.status} | ${cell(c.detail)} |`);
  if (notes.length) out.push('', '## Notes', '', ...notes.map((x) => `- ${x}`));
  out.push('', 'Pseudonymized, not anonymized: combinations of the remaining columns may still identify people. This report is not a compliance statement.');
  return out.join('\n') + '\n';
}

/** Verification checks as findings: failed (a kept property broke, or rows were lost) is confirmed; a kept column that
 *  still looks sensitive is suspected; preserved checks are not findings. Names and counts only. */
export const toFindings = (checks: Check[]) =>
  finish('data-masking', checks.filter((c) => c.status !== 'preserved').map((c) => ({
    ruleId: c.check, title: `${c.where}: ${c.check} ${c.status}`, description: c.detail, evidence: [], recommendations: [],
    ...(c.status === 'failed' ? { severity: 'high' as const, status: 'confirmed' as const }
      : c.status === 'not evaluated' ? { severity: 'info' as const, status: 'not_evaluated' as const }
      : c.check === 'residual' ? { severity: 'medium' as const, status: 'suspected' as const }
      : { severity: 'info' as const, status: 'confirmed' as const }),
  })));

export const findingsFile = (config: Config, checks: Check[]) => findingsJson('data-masking', toFindings(checks), { profile: config.profile, preserve: config.preserve });
