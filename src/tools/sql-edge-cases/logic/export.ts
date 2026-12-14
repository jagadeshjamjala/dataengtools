// A reproducible test as one SQL script for DuckDB: the tables, the query, and every check (each should return no
// rows). The user's own download, so it holds their query; nothing here runs. Pure.
import { checkSql, equivalenceSql } from './assert';
import { setupSql, type Dataset } from './data';
import type { Investigation } from './investigate';

export function toSqlScript(x: Exclude<Investigation, { error: string }>, data: Dataset, what: string): string {
  const out = [
    `-- SQL edge case test: ${what.replace(/\n/g, ' ')}`,
    '-- Runs in DuckDB (CLI, Python or Wasm). Every check below should return no rows.',
    '',
    '-- 1. Tables',
    ...setupSql(data),
    '',
    '-- 2. The query',
    `${x.query};`,
  ];
  const checks = x.checks.filter((c) => !c.error);
  if (checks.length || x.reference) out.push('', '-- 3. Checks (each returns the rows that break it)');
  for (const c of checks) out.push('', `-- ${c.label}`, `${checkSql(c.a, x.query, data)};`);
  if (x.reference) out.push('', `-- same rows as the reference query${x.ordered ? ' (order is compared on screen only)' : ''}`, `${equivalenceSql(x.query, x.reference)};`);
  return out.join('\n') + '\n';
}
