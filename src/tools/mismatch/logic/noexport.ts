// No-export mode: one profiling query per system, with identical output rows so results can be compared line by line.

export type TextType = 'VARCHAR(100)' | 'STRING';
export type NoExportInput = { table: string; keys: string[]; columns: string[]; numeric: string[]; textType: TextType };

// Output is SQL people will run: only these characters in names.
const NAME = /^[A-Za-z0-9_.$"]+$/;

export function validateNoExport(i: NoExportInput): string[] {
  const errs: string[] = [];
  if (!NAME.test(i.table)) errs.push('Table is required and may only use letters, digits and _ . $ "');
  if (!i.keys.length) errs.push('Add at least one key column.');
  for (const c of [...i.keys, ...i.columns, ...i.numeric]) if (!NAME.test(c)) errs.push(`Column "${c}" may only use letters, digits and _ . $ "`);
  return [...new Set(errs)];
}

export const splitList = (s: string) => s.split(/[\s,]+/).filter(Boolean);

export function profileSql(i: NoExportInput): string {
  const t = i.textType;
  const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;
  const row = (metric: string, col: string, expr: string, from = i.table) => `SELECT ${lit(metric)} AS metric, ${lit(col)} AS col, CAST(${expr} AS ${t}) AS val FROM ${from}`;
  const keyList = i.keys.join(', ');
  const parts = [
    row('row_count', '*', 'COUNT(*)'),
    row('distinct_keys', keyList, 'COUNT(*)', `(SELECT DISTINCT ${keyList} FROM ${i.table}) k`),
  ];
  const cols = [...new Set([...i.columns, ...i.numeric])];
  for (const c of cols) {
    parts.push(row('nulls', c, `SUM(CASE WHEN ${c} IS NULL THEN 1 ELSE 0 END)`));
    parts.push(row('min', c, `MIN(${c})`));
    parts.push(row('max', c, `MAX(${c})`));
  }
  for (const c of i.numeric) parts.push(row('sum', c, `SUM(${c})`));
  return `-- Profile of ${i.table}. Run the same query on both systems and compare the rows.\n-- Dates and decimals may print differently across systems: compare the values, not the formatting.\n${parts.join('\nUNION ALL\n')}\nORDER BY 1, 2;`;
}
