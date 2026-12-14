// Shareable exports: positions, counts and column names, never cell values (evidence raw text and notes stay on screen). Pure.
import type { Finding, Report } from './analyze';
import { DELIMITER_NAME } from './dialect';
import { finish, findingsJson } from '../../../lib/findings';

export const toFindings = (r: Report) =>
  finish('csv-autopsy', r.findings.map((f: Finding) => ({
    ruleId: f.rule, severity: f.severity, status: f.status === 'suspected' ? 'suspected' : 'confirmed', title: f.title,
    description: `${f.detail} ${f.why}`, affectedRecordCount: f.count, recommendations: [f.fix],
    evidence: f.evidence.map(({ record, line, endLine, byte, column, expected, actual }) => ({ record, line, endLine, byte, column, expected, actual })),
  })));

export function toJson(r: Report) {
  const { findings: _f, header: _header, ...rest } = r;
  return findingsJson('csv-autopsy', toFindings(r), { ...rest, header: r.header ? { columns: r.header.length } : null });
}

export const dialectLine = (r: Report) =>
  `${r.encoding.toUpperCase()}${r.bom ? ' with BOM' : ''}, ${DELIMITER_NAME[r.dialect.delimiter] ?? JSON.stringify(r.dialect.delimiter)}-separated, ` +
  `quote ${r.dialect.quote}, escape ${r.dialect.escape === '\\' ? 'backslash' : 'doubled quote'}, ${r.header ? 'header row' : 'no header row'}`;

export function toMarkdown(r: Report): string {
  const out = [
    '## CSV Autopsy',
    '',
    `- ${dialectLine(r)}`,
    `- ${r.records.toLocaleString('en-US')} data records, ${r.columns} columns, ${r.lines.toLocaleString('en-US')} lines, ${r.bytes.toLocaleString('en-US')} bytes`,
  ];
  if (r.encodingNote) out.push(`- ${r.encodingNote}`);
  out.push('');
  if (!r.findings.length) out.push('No problems found by the 20 checks.');
  for (const f of r.findings) {
    out.push(`### ${f.rule} ${f.title} (${f.severity}, ${f.status})`, '', f.detail);
    const where = f.evidence.map((e) => (e.line === e.endLine ? `line ${e.line}` : `lines ${e.line}–${e.endLine}`) + ` (byte ${e.byte})`);
    if (where.length) out.push(`First seen at: ${where.join(', ')}.`);
    out.push('', `**Fix:** ${f.fix}`, '');
  }
  out.push('_No cell values included._');
  return out.join('\n');
}
