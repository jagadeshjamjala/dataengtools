// Business rules the user writes, their evaluation, and the weighted score. Pure.
// A rule failing is a business-rule failure; the 25 checks stay observations.
import { isNum } from '../../mismatch/logic/parse';
import type { Cell, Table } from '../../mismatch/logic/types';
import { csvField } from '../../csv-autopsy/logic/repair';
import { isNullCell } from './profile';

export type RuleKind = 'not_null' | 'unique' | 'range' | 'allowed' | 'pattern' | 'relationship';
export const RULE_KINDS: { id: RuleKind; name: string }[] = [
  { id: 'not_null', name: 'Not empty' },
  { id: 'unique', name: 'Unique' },
  { id: 'range', name: 'Number in range' },
  { id: 'allowed', name: 'One of allowed values' },
  { id: 'pattern', name: 'Matches a pattern' },
  { id: 'relationship', name: 'Exists in a related file' },
];

export type Rule = {
  id: string;
  kind: RuleKind;
  column: string;
  weight: number; // > 0
  critical: boolean;
  min?: number;
  max?: number;
  values?: string[];
  pattern?: string; // JavaScript regex, matched against the whole value
  relatedFile?: string; // related file name
  relatedColumn?: string;
};

export type RuleResult = {
  rule: Rule;
  evaluated: boolean;
  reason?: string; // why not evaluated
  checked: number; // rows the rule applies to
  failed: number;
  rows: number[]; // first failing data rows (1-based)
  examples: string[]; // failing values: on screen and in the failed-rows file only
};

const ROWS = 20;

export const describe = (r: Rule): string => {
  switch (r.kind) {
    case 'not_null': return `${r.column} is never empty`;
    case 'unique': return `${r.column} is unique`;
    case 'range': return `${r.column} is a number${r.min !== undefined ? ` ≥ ${r.min}` : ''}${r.min !== undefined && r.max !== undefined ? ' and' : ''}${r.max !== undefined ? ` ≤ ${r.max}` : ''}`;
    case 'allowed': return `${r.column} is one of ${r.values?.length ?? 0} allowed values`;
    case 'pattern': return `${r.column} matches /${r.pattern}/`;
    case 'relationship': return `${r.column} exists in ${r.relatedFile}.${r.relatedColumn}`;
  }
};

/** Builds the per-row test; null for a rule that can't run. Empty values pass every rule except not_null (as in dbt). */
function tester(r: Rule, col: Cell[], related: Map<string, Table>): { test: (v: Cell) => boolean; reason?: string } | { reason: string } {
  switch (r.kind) {
    case 'not_null': return { test: (v) => !isNullCell(v) };
    case 'unique': {
      const counts = new Map<string, number>();
      for (const v of col) if (!isNullCell(v)) counts.set(v as string, (counts.get(v as string) ?? 0) + 1);
      return { test: (v) => isNullCell(v) || counts.get(v as string) === 1 };
    }
    case 'range':
      if (r.min === undefined && r.max === undefined) return { reason: 'no minimum or maximum given' };
      return { test: (v) => isNullCell(v) || (isNum(v as string) && (r.min === undefined || Number(v) >= r.min) && (r.max === undefined || Number(v) <= r.max)) };
    case 'allowed': {
      if (!r.values?.length) return { reason: 'no allowed values given' };
      const set = new Set(r.values);
      return { test: (v) => isNullCell(v) || set.has(v as string) };
    }
    case 'pattern': {
      if (!r.pattern) return { reason: 'no pattern given' };
      let re: RegExp;
      try { re = new RegExp(`^(?:${r.pattern})$`, 'u'); } catch (e) { return { reason: `the pattern is not a valid regular expression (${(e as Error).message})` }; }
      return { test: (v) => isNullCell(v) || re.test(v as string) };
    }
    case 'relationship': {
      const t = r.relatedFile ? related.get(r.relatedFile) : undefined;
      if (!t) return { reason: r.relatedFile ? `the related file ${r.relatedFile} is not loaded` : 'no related file chosen' };
      const j = t.columns.indexOf(r.relatedColumn ?? '');
      if (j < 0) return { reason: `${r.relatedFile} has no column ${r.relatedColumn}` };
      const keys = new Set(t.data[j].filter((v) => !isNullCell(v)) as string[]);
      return { test: (v) => isNullCell(v) || keys.has(v as string) };
    }
  }
}

export function evaluate(rule: Rule, t: Table, related: Map<string, Table>): RuleResult {
  const base = { rule, checked: 0, failed: 0, rows: [], examples: [] };
  const i = t.columns.indexOf(rule.column);
  if (i < 0) return { ...base, evaluated: false, reason: `no column ${rule.column} in this file` };
  const col = t.data[i];
  const x = tester(rule, col, related);
  if (!('test' in x)) return { ...base, evaluated: false, reason: x.reason };
  const rows: number[] = [];
  const examples: string[] = [];
  let failed = 0;
  col.forEach((v, r) => {
    if (x.test(v)) return;
    failed++;
    if (rows.length < ROWS) rows.push(r + 1);
    if (examples.length < 5 && v !== null && !examples.includes(v)) examples.push(v);
  });
  return { rule, evaluated: true, checked: col.length, failed, rows, examples };
}

export type Score = { score: number | null; evaluated: number; total: number; evaluatedWeight: number; totalWeight: number; criticalFailures: RuleResult[] };

/** 100 × Σ(weight × passing fraction) / Σ(evaluated weights). Rules that couldn't run are left out and shown as coverage. */
export function score(results: RuleResult[]): Score {
  const ev = results.filter((r) => r.evaluated);
  const evaluatedWeight = ev.reduce((s, r) => s + r.rule.weight, 0);
  const sum = ev.reduce((s, r) => s + r.rule.weight * (r.checked ? (r.checked - r.failed) / r.checked : 1), 0);
  return {
    score: evaluatedWeight ? (100 * sum) / evaluatedWeight : null,
    evaluated: ev.length, total: results.length, evaluatedWeight,
    totalWeight: results.reduce((s, r) => s + r.rule.weight, 0),
    criticalFailures: ev.filter((r) => r.rule.critical && r.failed > 0),
  };
}

/** Rules file import: a trust boundary, so every field is checked and unknown fields are dropped. */
export function parseRules(text: string): Rule[] {
  const data = JSON.parse(text) as unknown;
  const list = Array.isArray(data) ? data : (data as { rules?: unknown })?.rules;
  if (!Array.isArray(list)) throw new Error('expected a list of rules');
  if (list.length > 500) throw new Error('more than 500 rules');
  const str = (v: unknown, max = 200) => (typeof v === 'string' && v.length <= max ? v : undefined);
  const fin = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
  return list.map((x, n) => {
    const o = x as Record<string, unknown>;
    const kind = RULE_KINDS.find((k) => k.id === o?.kind)?.id;
    const column = str(o?.column);
    if (!kind || !column) throw new Error(`rule ${n + 1}: needs a known kind and a column`);
    const w = fin(o.weight);
    const values = Array.isArray(o.values) ? o.values.filter((v): v is string => typeof v === 'string').slice(0, 1000) : undefined;
    return {
      id: `r${n + 1}`, kind, column, weight: w !== undefined && w > 0 && w <= 100 ? w : 1, critical: o.critical === true,
      min: fin(o.min), max: fin(o.max), values, pattern: str(o.pattern, 500), relatedFile: str(o.relatedFile), relatedColumn: str(o.relatedColumn),
    };
  });
}

export const rulesToJson = (rules: Rule[]) =>
  JSON.stringify({ rules: rules.map(({ id: _id, ...r }) => Object.fromEntries(Object.entries(r).filter(([, v]) => v !== undefined))) }, null, 2);

/** Starting rules from what the data already shows: keys (unique, never empty) and likely foreign keys. Never from values. */
export function suggestRules(profiles: { name: string; kind: string; rows: number; nulls: number; distinct: number }[], relations: { column: string; file: string; relatedColumn: string }[]): Rule[] {
  const out: Rule[] = [];
  const add = (r: Omit<Rule, 'id' | 'weight' | 'critical'>, critical = false) => out.push({ id: `s${out.length + 1}`, weight: critical ? 3 : 1, critical, ...r });
  for (const p of profiles) {
    if (/(^|_)id$|Id$|(^|_)key$/.test(p.name) && p.rows >= 2 && p.nulls === 0 && p.distinct === p.rows) {
      add({ kind: 'not_null', column: p.name }, true);
      add({ kind: 'unique', column: p.name }, true);
    }
  }
  for (const r of relations) add({ kind: 'relationship', column: r.column, relatedFile: r.file, relatedColumn: r.relatedColumn });
  return out;
}

/** Every failing row of one rule as CSV, with its data row number first. The user's own data, for their own download. */
export function failedRowsCsv(rule: Rule, t: Table, related: Map<string, Table>): string {
  const i = t.columns.indexOf(rule.column);
  const x = i < 0 ? null : tester(rule, t.data[i], related);
  if (!x || !('test' in x)) return '';
  const lines = [['data_row', ...t.columns].map((v) => csvField(v, ',')).join(',')];
  for (let r = 0; r < t.rows; r++) if (!x.test(t.data[i][r])) lines.push([String(r + 1), ...t.data.map((c) => csvField(c[r] ?? '', ','))].join(','));
  return lines.join('\r\n') + '\r\n';
}
