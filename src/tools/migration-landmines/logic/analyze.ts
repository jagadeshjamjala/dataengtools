import { makeCtx, type Input } from './ctx';
import { sameRules, shippedRules } from '../rules';
import type { Differs, Rule, Same, Source, Target } from '../rules/types';

export type Finding = {
  rule: Rule;
  side: Differs; // the chosen target's behavior
  line: number; // first line
  lines: number[]; // every line (several for a grouped finding)
  input: Input;
  confidence: 'certain' | 'check';
  why: string;
  grouped: boolean;
};

export type Report = { findings: Finding[]; rulesChecked: number; errors: string[]; same: { rule: Rule; same: Same }[] };

const SEVERITY_RANK = { 'wrong-numbers': 0, 'wrong-rows': 1, subtle: 2 } as const;

export function analyze(source: Source, target: Target, sql: string, ddl = '', rules: Rule[] = shippedRules(source, target)): Report {
  const ctx = makeCtx(sql, ddl);
  const name = TARGET_NAME[target];
  const findings: Finding[] = [];
  const errors: string[] = [];
  for (const rule of rules) {
    const side = rule.targets[target] as Differs;
    let hits;
    try {
      hits = rule.detect(ctx);
    } catch {
      errors.push(`${rule.id} could not run on this input; its results are missing.`); // partial results, never a crash
      continue;
    }
    const seen = new Set<string>();
    const grouped = new Set<number>();
    for (const h of hits) {
      const input = h.input ?? 'sql';
      if (h.grouped) { grouped.add(h.line); continue; }
      const key = `${input}:${h.line}`;
      if (seen.has(key)) continue; // one finding per rule per line
      seen.add(key);
      findings.push({ rule, side, line: h.line, lines: [h.line], input, confidence: h.confidence, why: h.why.replaceAll('{target}', name), grouped: false });
    }
    for (const k of seen) if (k.startsWith('sql:')) grouped.delete(Number(k.slice(4)));
    if (grouped.size) {
      const lines = [...grouped].sort((a, b) => a - b);
      findings.push({
        rule, side, line: lines[0], lines, input: 'sql', confidence: 'check', grouped: true,
        why: `${lines.length} line${lines.length > 1 ? 's' : ''} where this could apply, depending on your data. Add DDL to narrow it down.`,
      });
    }
  }
  // Specific findings in line order (DDL after SQL), then grouped findings by severity.
  findings.sort((a, b) =>
    Number(a.grouped) - Number(b.grouped) ||
    (a.grouped ? SEVERITY_RANK[a.rule.severity] - SEVERITY_RANK[b.rule.severity] : 0) ||
    Number(a.input === 'ddl') - Number(b.input === 'ddl') ||
    a.line - b.line ||
    a.rule.id.localeCompare(b.rule.id),
  );
  return { findings, rulesChecked: rules.length, errors, same: sameRules(source, target) };
}

const SOURCE_NAME: Record<Source, string> = { teradata: 'Teradata', sqlserver: 'SQL Server' };
export const sourceName = (s: Source) => SOURCE_NAME[s];
const TARGET_NAME: Record<Target, string> = { snowflake: 'Snowflake', databricks: 'Databricks', bigquery: 'BigQuery' };
export const targetName = (t: Target) => TARGET_NAME[t];
export const severityLabel = { 'wrong-numbers': 'Wrong numbers', 'wrong-rows': 'Wrong rows', subtle: 'Subtle' } as const;

export const where = (f: Finding) =>
  `${f.input === 'ddl' ? 'DDL ' : ''}${f.grouped ? `lines ${f.lines.slice(0, 8).join(', ')}${f.lines.length > 8 ? ', …' : ''}` : `line ${f.line}`}`;

export function noFindingsMessage(r: Report) {
  return `No known landmines found. This checks ${r.rulesChecked} rules; it isn't proof the query is equivalent.`;
}

/** For a PR comment. Contains line numbers and rule text only, never the user's SQL. */
export function toMarkdown(source: Source, target: Target, r: Report): string {
  const head = `### Migration Landmines: ${SOURCE_NAME[source]} → ${TARGET_NAME[target]}\n\n`;
  if (!r.findings.length) return head + noFindingsMessage(r) + '\n';
  const body = r.findings
    .map((f) =>
      [
        `- [ ] **${where(f)}: ${f.rule.id} ${f.rule.title}** (${severityLabel[f.rule.severity]}, ${f.confidence === 'certain' ? 'certain' : 'check this'})`,
        `  ${f.why}`,
        `  ${SOURCE_NAME[source]}: ${f.rule.sourceBehavior} ${TARGET_NAME[target]}: ${f.side.behavior}`,
        `  Fix: ${f.side.fix} ([docs](${f.side.docs[0]}))`,
      ].join('\n'),
    )
    .join('\n');
  return `${head}${body}\n\n_Checked ${r.rulesChecked} rules. Not proof of equivalence._\n`;
}
