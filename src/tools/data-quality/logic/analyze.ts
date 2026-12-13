// One entry point for the worker and the tests: table → profiles + findings. Pure.
import type { Table } from '../../mismatch/logic/types';
import { NOT_EVALUATED, RULES, runChecks, type Finding, type Options } from './checks';
import { profileTable, type ColumnProfile } from './profile';

export type Report = {
  name: string;
  rows: number; // rows analysed
  totalRows: number; // rows in the file (more than rows when only the first MAX_ROWS were read)
  malformed: number; // CSV records with the wrong field count, skipped (CSV Autopsy explains them)
  columns: number;
  profiles: ColumnProfile[];
  findings: Finding[];
  notEvaluated: { rule: string; title: string; why: string }[];
};

const SEV = { high: 0, medium: 1, low: 2, info: 3 } as const;

export function analyze(t: Table, o: Options, totalRows = t.rows, malformed = 0): Report {
  const profiles = profileTable(t);
  const findings = runChecks(t, profiles, o).sort((a, b) => SEV[a.severity] - SEV[b.severity] || a.rule.localeCompare(b.rule));
  return {
    name: t.name, rows: t.rows, totalRows, malformed, columns: t.columns.length, profiles, findings,
    notEvaluated: Object.entries(NOT_EVALUATED).map(([rule, why]) => ({ rule, title: RULES.find((r) => r.id === rule)!.title, why })),
  };
}
