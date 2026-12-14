// One entry point for the worker and the tests: table (+ baseline, related files, rules) → report. Pure.
import type { Table } from '../../mismatch/logic/types';
import { RULES, runChecks, type Finding, type Options } from './checks';
import { compareBaseline, DEFAULT_COMPARE, orphans, suggestRelations, type CompareOptions } from './compare';
import { profileTable, type ColumnProfile } from './profile';
import { evaluate, score, type Rule, type RuleResult, type Score } from './rules';

export type Report = {
  name: string;
  rows: number; // rows analysed
  totalRows: number; // rows in the file (more than rows when only the first MAX_ROWS were read)
  malformed: number; // CSV records with the wrong field count, skipped (CSV Autopsy explains them)
  columns: number;
  profiles: ColumnProfile[];
  findings: Finding[];
  notEvaluated: { rule: string; title: string; why: string }[];
  baseline?: { name: string; rows: number };
  related: { name: string; rows: number }[];
  relations: { column: string; file: string; relatedColumn: string }[];
  rules: RuleResult[];
  score: Score;
};

export type Extra = { baseline?: Table; related?: Table[]; rules?: Rule[]; compare?: CompareOptions; sampled?: boolean };
const SEV = { high: 0, medium: 1, low: 2, info: 3 } as const;

export function analyze(t: Table, o: Options, totalRows = t.rows, malformed = 0, x: Extra = {}): Report {
  const profiles = profileTable(t);
  const related = x.related ?? [];
  const findings = runChecks(t, profiles, o);
  const notEvaluated: Report['notEvaluated'] = [];
  const skip = (rule: string, why: string) => notEvaluated.push({ rule, title: RULES.find((r) => r.id === rule)!.title, why });
  const relations = suggestRelations(t, related);
  if (!related.length) skip('DQ-016', 'add a related file (for example the customers file for an orders file)');
  else if (!relations.length) skip('DQ-016', 'no column shares a name with a unique ID column in the related files; add a relationship rule instead');
  else findings.push(...orphans(t, related));
  if (x.baseline) findings.push(...compareBaseline(t, profiles, x.baseline, profileTable(x.baseline), x.compare ?? DEFAULT_COMPARE));
  else { skip('DQ-019', 'add a baseline file (an earlier load of the same data)'); skip('DQ-020', 'add a baseline file (an earlier load of the same data)'); }
  findings.sort((a, b) => SEV[a.severity] - SEV[b.severity] || a.rule.localeCompare(b.rule));
  const relMap = new Map(related.map((r) => [r.name, r]));
  const rules = (x.rules ?? []).map((r) => evaluate(r, t, relMap));
  return {
    name: t.name, rows: t.rows, totalRows, malformed, columns: t.columns.length, profiles, findings, notEvaluated,
    baseline: x.baseline && { name: x.baseline.name, rows: x.baseline.rows },
    related: related.map((r) => ({ name: r.name, rows: r.rows })), relations, rules, score: score(rules),
  };
}
