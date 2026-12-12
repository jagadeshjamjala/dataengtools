// No-files mode: the same checks as SQL to run in the warehouse. Names are restricted because people run this.
import type { Pair } from '../../mismatch/logic/types';

export type SqlInput = { left: string; right: string; keys: Pair[]; measure: string };
const NAME = /^[A-Za-z0-9_.$"]+$/;
const BAD = 'may only use letters, digits and _ . $ "';

export function validateSql(i: SqlInput): string[] {
  const e: string[] = [];
  if (!NAME.test(i.left)) e.push(`Left table is required and ${BAD}`);
  if (!NAME.test(i.right)) e.push(`Right table is required and ${BAD}`);
  if (!i.keys.length) e.push('Add at least one join key pair.');
  for (const [l, r] of i.keys) for (const c of [l, r]) if (!NAME.test(c)) e.push(`Key column "${c}" ${BAD}`);
  if (i.measure && !NAME.test(i.measure)) e.push(`Measure column "${i.measure}" ${BAD}`);
  return [...new Set(e)];
}

export function joinSql(i: SqlInput): string {
  const on = i.keys.map(([l, r]) => `l.${l} = r.${r}`).join(' AND ');
  const from = (j: string) => `FROM ${i.left} l ${j} ${i.right} r ON ${on}`;
  const keyStats = (side: string, table: string, cols: string[]) =>
    `SELECT '${side}' AS side, COUNT(*) AS key_values, SUM(CASE WHEN n > 1 THEN 1 ELSE 0 END) AS repeated_keys, MAX(n) AS max_rows_per_key\n` +
    `FROM (SELECT ${cols.join(', ')}, COUNT(*) AS n FROM ${table} WHERE ${cols.map((c) => `${c} IS NOT NULL`).join(' AND ')} GROUP BY ${cols.join(', ')}) g`;
  const m = i.measure;
  return [
    '-- 1. Rows (and the measure) before and after the join',
    'SELECT',
    `  (SELECT COUNT(*) FROM ${i.left}) AS left_rows,`,
    `  (SELECT COUNT(*) ${from('JOIN')}) AS rows_after_inner_join,`,
    `  (SELECT COUNT(*) ${from('LEFT JOIN')}) AS rows_after_left_join${m ? ',' : ''}`,
    ...(m
      ? [
          `  (SELECT SUM(${m}) FROM ${i.left}) AS ${m}_before,`,
          `  (SELECT SUM(l.${m}) ${from('JOIN')}) AS ${m}_after_inner_join,`,
          `  (SELECT SUM(l.${m}) ${from('LEFT JOIN')}) AS ${m}_after_left_join`,
        ]
      : []),
    ';',
    '',
    '-- 2. Is the key unique on each side? repeated_keys > 0 on the right means the join adds rows',
    `${keyStats('left', i.left, i.keys.map((k) => k[0]))}\nUNION ALL\n${keyStats('right', i.right, i.keys.map((k) => k[1]))};`,
    '',
    '-- 3. Right-side keys that fan out, worst first (add LIMIT 20 or TOP 20 for your database)',
    `SELECT ${i.keys.map((k) => k[1]).join(', ')}, COUNT(*) AS right_rows FROM ${i.right} GROUP BY ${i.keys.map((k) => k[1]).join(', ')} HAVING COUNT(*) > 1 ORDER BY right_rows DESC;`,
    '',
    '-- 4. Left rows with no match (NULL keys never match)',
    `SELECT COUNT(*) AS left_rows_without_match ${from('LEFT JOIN')} WHERE r.${i.keys[0][1]} IS NULL;`,
  ].join('\n') + '\n';
}
