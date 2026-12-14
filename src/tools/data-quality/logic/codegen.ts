// Rules → checks to keep: SQL (DuckDB), pandas, PySpark and dbt YAML. Pure.
// Names: SQL through sqlName (unsafe names are skipped, never printed); Python and YAML get JSON string literals,
// which are valid Python strings and YAML double-quoted scalars.
// Run on the example (2026-12-13): pandas 3.1.2 matched every count; DuckDB 2.0.1 matched except as the comments say. PySpark not run. dbt syntax from docs.getdbt.com data-tests (2026-12-13).
import { isColumnName, isTableName } from '../../../lib/sqlName';
import { describe, type Rule } from './rules';

export type Target = 'sql' | 'pandas' | 'pyspark' | 'dbt';
export const TARGETS: { id: Target; name: string }[] = [
  { id: 'sql', name: 'SQL (DuckDB)' }, { id: 'pandas', name: 'pandas' }, { id: 'pyspark', name: 'PySpark' }, { id: 'dbt', name: 'dbt' },
];

const q = (s: string) => JSON.stringify(s);
const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;
const oneLine = (s: string) => s.replace(/[\r\n\u2028\u2029]+/g, ' ');
const tableOf = (file: string) => { const b = file.replace(/\.[^.]+$/, '').replace(/[^A-Za-z0-9_]/g, '_'); return /^[A-Za-z_]/.test(b) ? b : `t_${b}`; };

export function sql(rules: Rule[], table: string): string {
  if (!isTableName(table)) return '-- The table name must be letters, digits, _ and $ (optionally "quoted"), with up to two dots.';
  return rules.map((r, n) => {
    const head = `-- ${n + 1}. ${oneLine(describe(r))}: returns the failing rows`;
    if (!isColumnName(r.column)) return `-- ${n + 1}. skipped: this column name can't be written safely in SQL; rename it or write this check by hand.`;
    const c = r.column;
    switch (r.kind) {
      case 'not_null': return `${head} (SQL NULLs only: text such as 'NULL' or 'N/A', which this tool counts as empty, needs its own condition)\nSELECT * FROM ${table} WHERE ${c} IS NULL;`;
      case 'unique': return `-- ${n + 1}. ${oneLine(describe(r))}: returns each repeated value and how often it appears\nSELECT ${c}, COUNT(*) AS n FROM ${table} WHERE ${c} IS NOT NULL GROUP BY ${c} HAVING COUNT(*) > 1;`;
      case 'range': {
        const cond = [r.min !== undefined && `${c} < ${r.min}`, r.max !== undefined && `${c} > ${r.max}`].filter(Boolean).join(' OR ');
        return `${head}\nSELECT * FROM ${table} WHERE ${cond || 'FALSE'};`;
      }
      case 'allowed': return `${head}\nSELECT * FROM ${table} WHERE ${c} NOT IN (${(r.values ?? []).map(lit).join(', ') || 'NULL'});`;
      case 'pattern': return `${head} (RE2 syntax; check the pattern if it uses lookarounds)\nSELECT * FROM ${table} WHERE NOT regexp_full_match(CAST(${c} AS VARCHAR), ${lit(r.pattern ?? '')});`;
      case 'relationship': {
        const rt = tableOf(r.relatedFile ?? 'related');
        if (!isColumnName(r.relatedColumn ?? '')) return `-- ${n + 1}. skipped: the related column name can't be written safely in SQL.`;
        return `${head}\nSELECT * FROM ${table} t\nWHERE t.${c} IS NOT NULL\n  AND NOT EXISTS (SELECT 1 FROM ${rt} r WHERE r.${r.relatedColumn} = t.${c});`;
      }
    }
  }).join('\n\n') + '\n';
}

export function pandas(rules: Rule[], file: string): string {
  const files = [...new Set(rules.filter((r) => r.kind === 'relationship' && r.relatedFile).map((r) => r.relatedFile!))];
  const lines = ['import pandas as pd', '', '# Every column as text, as this tool reads it; empty cells become NaN.', `df = pd.read_csv(${q(file)}, dtype=str)`];
  files.forEach((f, i) => lines.push(`related_${i} = pd.read_csv(${q(f)}, dtype=str)`));
  lines.push('', 'checks = {}');
  for (const r of rules) {
    const c = `df[${q(r.column)}]`;
    let mask: string;
    switch (r.kind) {
      case 'not_null': mask = `${c}.isna()`; break;
      case 'unique': mask = `${c}.notna() & ${c}.duplicated(keep=False)`; break;
      case 'range': {
        const v = `pd.to_numeric(${c}, errors="coerce")`;
        const ok = [r.min !== undefined && `(${v} >= ${r.min})`, r.max !== undefined && `(${v} <= ${r.max})`].filter(Boolean).join(' & ') || 'True';
        mask = `${c}.notna() & ~(${ok})`;
        break;
      }
      case 'allowed': mask = `${c}.notna() & ~${c}.isin([${(r.values ?? []).map(q).join(', ')}])`; break;
      case 'pattern': mask = `${c}.notna() & ~${c}.str.fullmatch(${q(r.pattern ?? '')}, na=False)`; break;
      case 'relationship': mask = `${c}.notna() & ~${c}.isin(related_${files.indexOf(r.relatedFile!)}[${q(r.relatedColumn ?? '')}])`; break;
    }
    lines.push(`checks[${q(describe(r))}] = df[${mask}]`);
  }
  lines.push('', 'for name, failed in checks.items():', '    print(f"{len(failed):>8} failing  {name}")');
  return lines.join('\n') + '\n';
}

export function pyspark(rules: Rule[], file: string): string {
  const col = (s: string) => `F.col(${q('`' + s.replace(/`/g, '``') + '`')})`;
  const files = [...new Set(rules.filter((r) => r.kind === 'relationship' && r.relatedFile).map((r) => r.relatedFile!))];
  const lines = ['from pyspark.sql import SparkSession, functions as F', '', 'spark = SparkSession.builder.getOrCreate()', '# Every column as text (no inferSchema), as this tool reads it.', `df = spark.read.csv(${q(file)}, header=True)`];
  files.forEach((f, i) => lines.push(`related_${i} = spark.read.csv(${q(f)}, header=True)`));
  lines.push('', 'checks = {}');
  for (const r of rules) {
    const c = col(r.column);
    let expr: string;
    switch (r.kind) {
      case 'not_null': expr = `df.filter(${c}.isNull())`; break;
      case 'unique': expr = `df.filter(${c}.isNotNull()).join(df.groupBy(${c}).count().filter("count > 1").drop("count"), ${q(r.column)})`; break;
      case 'range': {
        const v = `${c}.cast("double")`;
        const ok = [r.min !== undefined && `(${v} >= ${r.min})`, r.max !== undefined && `(${v} <= ${r.max})`].filter(Boolean).join(' & ') || 'F.lit(True)';
        expr = `df.filter(${c}.isNotNull() & ~F.coalesce(${ok}, F.lit(False)))`;
        break;
      }
      case 'allowed': expr = `df.filter(${c}.isNotNull() & ~${c}.isin([${(r.values ?? []).map(q).join(', ')}]))`; break;
      case 'pattern': expr = `df.filter(${c}.isNotNull() & ~${c}.rlike(${q(`^(?:${r.pattern ?? ''})$`)}))  # Java regex syntax`; break;
      case 'relationship': {
        const rel = `related_${files.indexOf(r.relatedFile!)}`;
        expr = `df.filter(${c}.isNotNull()).join(${rel}.select(${col(r.relatedColumn ?? '')}.alias(${q(r.column)})).distinct(), ${q(r.column)}, "left_anti")`;
        break;
      }
    }
    lines.push(`checks[${q(describe(r))}] = ${expr}`);
  }
  lines.push('', 'for name, failed in checks.items():', '    print(f"{failed.count():>8} failing  {name}")');
  return lines.join('\n') + '\n';
}

export function dbt(rules: Rule[], model: string): string {
  const name = tableOf(model);
  const lines = [
    '# dbt 1.10.5 and later nest test arguments under "arguments:"; for older versions, move them up one level.',
    '# accepted_range needs the dbt_utils package.',
    'models:', `  - name: ${name}`, '    columns:',
  ];
  const byCol = new Map<string, Rule[]>();
  for (const r of rules) byCol.set(r.column, [...(byCol.get(r.column) ?? []), r]);
  for (const [column, rs] of byCol) {
    lines.push(`      - name: ${q(column)}`, '        data_tests:');
    for (const r of rs) {
      switch (r.kind) {
        case 'not_null': lines.push('          - not_null'); break;
        case 'unique': lines.push('          - unique'); break;
        case 'allowed': lines.push('          - accepted_values:', '              arguments:', `                values: [${(r.values ?? []).map(q).join(', ')}]`); break;
        case 'range':
          lines.push('          - dbt_utils.accepted_range:', '              arguments:');
          if (r.min !== undefined) lines.push(`                min_value: ${r.min}`);
          if (r.max !== undefined) lines.push(`                max_value: ${r.max}`);
          break;
        case 'relationship': lines.push('          - relationships:', '              arguments:', `                to: ref('${tableOf(r.relatedFile ?? 'related')}')`, `                field: ${q(r.relatedColumn ?? '')}`); break;
        case 'pattern': lines.push('          # pattern: dbt has no built-in test for this; use a singular test with your warehouse\'s regex function.'); break;
      }
    }
    if (rs.every((r) => r.kind === 'pattern')) lines.push('          []');
  }
  return lines.join('\n') + '\n';
}

export const generate = (t: Target, rules: Rule[], file: string, table: string) =>
  t === 'sql' ? sql(rules, table) : t === 'pandas' ? pandas(rules, file) : t === 'pyspark' ? pyspark(rules, file) : dbt(rules, file);
