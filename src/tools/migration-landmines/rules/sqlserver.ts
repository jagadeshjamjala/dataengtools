import { args, type Ctx, type Hit } from '../logic/ctx';
import { constraints, decimalToInt, intDivision, nullOrdering, stringCompare } from './detectors';
import { BQ } from './bigquery';
import { DB } from './databricks';
import { D } from './docs';
import type { Rule } from './types';

const calls = (ctx: Ctx, name: string, f: (i: number, a: [number, number][]) => Hit | null): Hit[] =>
  ctx.sql.flatMap((t, i) => {
    if (t.u !== name || ctx.sql[i + 1]?.v !== '(') return [];
    const h = f(i, args(ctx.sql, i));
    return h ? [h] : [];
  });

export const sqlserverRules: Rule[] = [
  {
    id: 'MS01', source: 'sqlserver', title: 'Integer division', severity: 'wrong-numbers',
    sourceBehavior: 'Integer / integer truncates the result.',
    example: { sql: 'SELECT 7/2;', source: '3' },
    sourceDocs: [D.msDivide],
    targets: {
      snowflake: {
        behavior: 'Integer / integer returns a decimal.',
        result: '3.500000',
        fix: 'TRUNC(a / b) to keep SQL Server results, or cast one side to DECIMAL if you wanted the fraction.',
        docs: [D.sfDivision], verified: true,
      },
      databricks: DB.division,
      bigquery: BQ.division,
    },
    detect: intDivision,
  },
  {
    id: 'MS02', source: 'sqlserver', title: 'Decimal cast to INT', severity: 'wrong-numbers',
    sourceBehavior: 'Converting a decimal to int truncates (10.6496 -> 10).',
    example: { sql: 'SELECT CAST(1.6 AS INT);', source: '1' },
    sourceDocs: [D.msCast],
    targets: {
      snowflake: {
        behavior: 'Casting to an integer rounds.',
        result: '2',
        fix: 'TRUNC(x) before the cast.',
        docs: [D.sfCast], verified: true,
      },
      databricks: DB.castInt,
      bigquery: BQ.castInt,
    },
    detect: (ctx) => decimalToInt(ctx, true),
  },
  {
    id: 'MS03', source: 'sqlserver', title: 'Case-insensitive comparison', severity: 'wrong-rows',
    sourceBehavior: 'Default collations are case-insensitive (_CI_), so =, joins and GROUP BY ignore case.',
    example: { sql: "SELECT * FROM customers WHERE name = 'ALICE';  -- stored: 'Alice'", source: '1 row' },
    sourceDocs: [D.msCollation],
    targets: {
      snowflake: {
        behavior: 'Comparisons are case-sensitive by default.',
        result: '0 rows',
        fix: "UPPER() both sides, or COLLATE 'en-ci' on the Snowflake column.",
        docs: [D.sfCollation], verified: true,
      },
      databricks: DB.caseCompare,
      bigquery: BQ.caseCompare,
    },
    detect: (ctx) => stringCompare(ctx, 'case', 'sqlserver'),
  },
  {
    id: 'MS04', source: 'sqlserver', title: 'Trailing spaces in comparisons', severity: 'wrong-rows',
    sourceBehavior: "'abc' and 'abc ' are equal for most comparisons (not LIKE).",
    example: { sql: "SELECT * FROM orders WHERE code = 'A1';  -- stored: 'A1  '", source: '1 row' },
    sourceDocs: [D.msStringCompare],
    targets: {
      snowflake: {
        behavior: "Trailing spaces are significant unless the 'rtrim' collation is used.",
        result: '0 rows',
        fix: 'RTRIM() both sides, or trim the data on load.',
        docs: [D.sfCollation], verified: true,
      },
      databricks: DB.trailingSpaces,
      bigquery: BQ.trailingSpaces,
    },
    detect: (ctx) => stringCompare(ctx, 'spaces', 'sqlserver'),
  },
  {
    id: 'MS05', source: 'sqlserver', title: 'Uniqueness not enforced', severity: 'wrong-rows',
    sourceBehavior: 'PRIMARY KEY and UNIQUE constraints reject duplicates.',
    example: { sql: 'INSERT INTO customers (id) VALUES (1), (1);', source: 'Error: duplicate' },
    sourceDocs: [D.msPk],
    targets: {
      snowflake: {
        behavior: 'PRIMARY KEY and UNIQUE are not enforced on standard tables.',
        result: '2 rows stored',
        fix: 'Add a duplicate test on the key after every load.',
        docs: [D.sfConstraints], verified: true,
      },
      databricks: DB.unique,
      bigquery: BQ.unique,
    },
    detect: constraints,
  },
  {
    id: 'MS06', source: 'sqlserver', title: 'NULLs sort first', severity: 'wrong-rows',
    sourceBehavior: 'NULL is treated as the lowest value: first in ascending order.',
    example: { sql: 'SELECT d FROM t ORDER BY d;  -- d = NULL, 2026-01-05', source: 'NULL, 2026-01-05' },
    sourceDocs: [D.msOrderBy],
    targets: {
      snowflake: {
        behavior: 'NULLs sort last in ascending order (DEFAULT_NULL_ORDERING = LAST).',
        result: '2026-01-05, NULL',
        fix: 'Add NULLS FIRST to the ORDER BY.',
        docs: [D.sfOrderBy], verified: true,
      },
      databricks: DB.nullsFirst,
      bigquery: BQ.nullsFirst,
    },
    detect: (ctx) => nullOrdering(ctx, 'sqlserver'),
  },
  {
    id: 'MS07', source: 'sqlserver', title: 'LEN ignores trailing spaces', severity: 'wrong-numbers',
    sourceBehavior: 'LEN excludes trailing spaces.',
    example: { sql: "SELECT LEN('ab  ');", source: '2' },
    sourceDocs: [D.msLen],
    targets: {
      snowflake: {
        behavior: 'LEN/LENGTH count them (RTRIMMED_LENGTH is the trimming variant).',
        result: '4',
        fix: 'LEN(RTRIM(x)), or RTRIMMED_LENGTH(x).',
        docs: [D.sfRtrimmedLength], verified: true,
      },
      databricks: DB.len,
      bigquery: BQ.len,
    },
    detect: (ctx) =>
      calls(ctx, 'LEN', (i, a) => {
        if (a.length !== 1) return null;
        const first = ctx.sql[a[0][0]];
        if (first.u === 'RTRIM' || first.u === 'TRIM') return null;
        if (a[0][1] - a[0][0] === 1 && first.t === 'str') return / $/.test(first.v) ? { line: ctx.sql[i].line, confidence: 'certain', why: 'The literal ends with spaces.' } : null;
        return { line: ctx.sql[i].line, confidence: 'check', why: 'Differs whenever the value has trailing spaces (common in CHAR columns).' };
      }),
  },
  {
    id: 'MS08', source: 'sqlserver', title: 'CONCAT with NULL', severity: 'subtle',
    sourceBehavior: 'CONCAT converts NULL arguments to empty strings.',
    example: { sql: "SELECT CONCAT('a', NULL);", source: "'a'" },
    sourceDocs: [D.msConcat],
    targets: {
      snowflake: {
        behavior: 'CONCAT returns NULL if any argument is NULL.',
        result: 'NULL',
        fix: "COALESCE(x, '') around each argument that can be NULL.",
        docs: [D.sfConcat], verified: true,
      },
      databricks: DB.concatNull,
      bigquery: BQ.concatNull,
    },
    detect: (ctx) =>
      calls(ctx, 'CONCAT', (i, a) => {
        const line = ctx.sql[i].line;
        const risky = a.filter(([s, e]) => {
          const f = ctx.sql[s];
          if (e - s === 1 && (f.t === 'str' || f.t === 'num')) return false;
          if (f.u === 'COALESCE' || f.u === 'ISNULL') return false;
          if (e - s === 1) return !ctx.col(f.v)?.notNull;
          return true;
        });
        if (!risky.length) return null;
        if (risky.some(([s, e]) => e - s === 1 && ctx.sql[s].u === 'NULL')) return { line, confidence: 'certain', why: 'A NULL argument: the whole result becomes NULL.' };
        return { line, confidence: 'check', why: `${risky.length} argument(s) may be NULL; any NULL makes the result NULL.` };
      }),
  },
  {
    id: 'MS09', source: 'sqlserver', title: 'DATEDIFF(week) week start', severity: 'wrong-numbers',
    sourceBehavior: 'DATEDIFF always counts weeks starting on Sunday.',
    example: { sql: "SELECT DATEDIFF(week, '2026-01-04', '2026-01-05');  -- Sun to Mon", source: '0' },
    sourceDocs: [D.msDatediff],
    targets: {
      snowflake: {
        behavior: 'DATEDIFF(week) follows WEEK_START; the default 0 counts weeks starting on Monday.',
        result: '1',
        fix: 'Set WEEK_START = 7 for the session, or compute on DATE_TRUNC to the intended week start.',
        docs: [D.sfDatediff, D.sfWeeks], verified: true,
      },
      databricks: DB.datediffWeek,
      bigquery: BQ.datediffWeek,
    },
    detect: (ctx) =>
      calls(ctx, 'DATEDIFF', (i, a) => {
        const p = a[0] && a[0][1] - a[0][0] === 1 ? ctx.sql[a[0][0]] : undefined;
        return p && ['WEEK', 'WK', 'WW'].includes(p.u.replace(/'/g, '')) ? { line: ctx.sql[i].line, confidence: 'certain', why: 'Week counts differ for some date pairs.' } : null;
      }),
  },
  {
    id: 'MS10', source: 'sqlserver', title: 'DATEPART(weekday) numbering', severity: 'wrong-numbers',
    sourceBehavior: 'With the US English default (DATEFIRST 7), Sunday = 1 ... Saturday = 7.',
    example: { sql: "SELECT DATEPART(weekday, '2026-01-04');  -- a Sunday", source: '1' },
    sourceDocs: [D.msDatepart, D.msDatefirst],
    targets: {
      snowflake: {
        behavior: 'DAYOFWEEK with WEEK_START 0 returns Sunday = 0 ... Saturday = 6.',
        result: '0',
        fix: 'Add 1 to DAYOFWEEK, or set WEEK_START = 7 so weeks start on Sunday and DAYOFWEEK returns Sunday = 1.',
        docs: [D.sfWeeks], verified: true,
      },
      databricks: DB.weekday,
      bigquery: BQ.weekday,
    },
    detect: (ctx) =>
      calls(ctx, 'DATEPART', (i, a) => {
        const p = a[0] && a[0][1] - a[0][0] === 1 ? ctx.sql[a[0][0]] : undefined;
        return p && ['WEEKDAY', 'DW'].includes(p.u) ? { line: ctx.sql[i].line, confidence: 'check', why: 'Off by one under the default settings; depends on SET DATEFIRST in the source.' } : null;
      }),
  },
];
