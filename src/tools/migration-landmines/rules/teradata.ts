import type { Hit } from '../logic/ctx';
import { constraints, decimalToInt, intDivision, nullOrdering, stringCompare } from './detectors';
import { BQ } from './bigquery';
import { DB } from './databricks';
import { D } from './docs';
import type { Rule } from './types';

const AGGREGATES = new Set(['SUM', 'AVG', 'COUNT', 'MIN', 'MAX', 'STDDEV_SAMP', 'STDDEV_POP', 'VAR_SAMP', 'VAR_POP', 'CORR', 'COVAR_POP', 'COVAR_SAMP', 'REGR_SLOPE']);

export const teradataRules: Rule[] = [
  {
    id: 'TD01', source: 'teradata', title: 'Integer division', severity: 'wrong-numbers',
    sourceBehavior: 'Integer / integer truncates the result.',
    example: { sql: 'SELECT 7/2;', source: '3' },
    sourceDocs: [D.sfTdConsiderations],
    targets: {
      snowflake: {
        behavior: 'Integer / integer returns a decimal.',
        result: '3.500000',
        fix: 'Make the intent explicit: TRUNC(a / b) to keep Teradata results, or cast one side to DECIMAL if you wanted the fraction.',
        docs: [D.sfDivision], verified: true,
      },
      databricks: DB.division,
      bigquery: BQ.division,
    },
    detect: intDivision,
  },
  {
    id: 'TD02', source: 'teradata', title: 'Decimal cast to INTEGER', severity: 'wrong-numbers',
    sourceBehavior: 'CAST(1.6 AS INTEGER) truncates to 1.',
    example: { sql: 'SELECT CAST(1.6 AS INTEGER);', source: '1' },
    sourceDocs: [D.sfTdConsiderations],
    targets: {
      snowflake: {
        behavior: 'CAST(1.6 AS INTEGER) rounds to 2.',
        result: '2',
        fix: 'TRUNC(x) before the cast: CAST(TRUNC(x) AS INTEGER).',
        docs: [D.sfCast], verified: true,
      },
      databricks: DB.castInt,
      bigquery: BQ.castInt,
    },
    detect: (ctx) => decimalToInt(ctx, false),
  },
  {
    id: 'TD03', source: 'teradata', title: 'Window aggregate with ORDER BY and no frame', severity: 'wrong-numbers',
    sourceBehavior: 'With ORDER BY and no ROWS clause, the aggregate covers the whole partition.',
    example: { sql: 'SELECT SUM(x) OVER (ORDER BY d) FROM t;  -- x = 1, 2, 3', source: '6, 6, 6' },
    sourceDocs: [D.tdWindow],
    targets: {
      snowflake: {
        behavior: 'With ORDER BY and no frame, the default frame is RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW: a running total.',
        result: '1, 3, 6',
        fix: 'State the frame: ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING (Teradata result) or drop the ORDER BY.',
        docs: [D.sfWindowFrames], verified: true,
      },
      databricks: DB.windowFrame,
      bigquery: BQ.windowFrame,
    },
    detect(ctx) {
      const out: Hit[] = [];
      const toks = ctx.sql;
      toks.forEach((t, i) => {
        if (t.u !== 'OVER' || toks[i + 1]?.v !== '(' || toks[i + 1].m < 0) return;
        const fnClose = toks[i - 1];
        const fn = fnClose?.v === ')' && fnClose.m > 0 ? toks[fnClose.m - 1] : undefined;
        if (!fn || !AGGREGATES.has(fn.u)) return;
        const win = toks.slice(i + 2, toks[i + 1].m);
        if (win.some((w) => w.u === 'ORDER') && !win.some((w) => w.u === 'ROWS' || w.u === 'RANGE')) {
          out.push({ line: fn.line, confidence: 'certain', why: `${fn.u}(...) OVER with ORDER BY and no frame: whole partition in Teradata, running total in {target}.` });
        }
      });
      return out;
    },
  },
  {
    id: 'TD04', source: 'teradata', title: 'SET table drops duplicate rows', severity: 'wrong-rows',
    sourceBehavior: 'INSERT ... SELECT into a SET table silently discards duplicate rows.',
    example: { sql: 'INSERT INTO set_t SELECT 1 UNION ALL SELECT 1;', source: '1 row stored' },
    sourceDocs: [D.tdSetInsert, D.tdTableKind],
    targets: {
      snowflake: {
        behavior: 'Snowflake has no SET tables: every row is kept.',
        result: '2 rows stored',
        fix: 'Dedupe explicitly when loading: SELECT DISTINCT, or QUALIFY ROW_NUMBER() ... = 1.',
        docs: [D.sfCreateTable], verified: true,
      },
      databricks: DB.setTable,
      bigquery: BQ.setTable,
    },
    detect(ctx) {
      const out: Hit[] = [];
      for (const [input, toks] of [['sql', ctx.sql], ['ddl', ctx.ddl]] as const) {
        toks.forEach((t, i) => {
          if (t.u !== 'CREATE') return;
          let k = i + 1;
          const mods: string[] = [];
          while (toks[k] && toks[k].u !== 'TABLE' && k - i < 6) mods.push(toks[k++].u);
          if (toks[k]?.u !== 'TABLE' || mods.some((m) => ['VIEW', 'INDEX', 'MACRO', 'PROCEDURE'].includes(m))) return;
          if (mods.includes('MULTISET')) return;
          // CREATE TABLE ... AS copies: kind comes from the source table, so still worth a check
          if (mods.includes('SET')) out.push({ line: t.line, input, confidence: 'certain', why: 'CREATE SET TABLE: inserts of duplicate rows are silently dropped.' });
          else out.push({ line: t.line, input, confidence: 'check', why: 'Neither SET nor MULTISET: SET in Teradata session mode, MULTISET in ANSI mode.' });
        });
      }
      return out;
    },
  },
  {
    id: 'TD05', source: 'teradata', title: 'Case-insensitive comparison', severity: 'wrong-rows',
    sourceBehavior: 'In Teradata session mode, character comparisons default to NOT CASESPECIFIC.',
    example: { sql: "SELECT * FROM customers WHERE name = 'ALICE';  -- stored: 'Alice'", source: '1 row' },
    sourceDocs: [D.sfTdSessionModes],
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
    detect: (ctx) => stringCompare(ctx, 'case', 'teradata'),
  },
  {
    id: 'TD06', source: 'teradata', title: 'Trailing spaces in comparisons', severity: 'wrong-rows',
    sourceBehavior: 'Trailing spaces are ignored when comparing strings.',
    example: { sql: "SELECT * FROM orders WHERE code = 'A1';  -- stored: 'A1  '", source: '1 row' },
    sourceDocs: [D.sfTdSessionModes],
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
    detect: (ctx) => stringCompare(ctx, 'spaces', 'teradata'),
  },
  {
    id: 'TD07', source: 'teradata', title: 'UNION width set by the first SELECT', severity: 'subtle',
    sourceBehavior: 'The first SELECT sets each character column length; longer values from later SELECTs are truncated.',
    example: { sql: "SELECT 'ab' UNION ALL SELECT 'abcdef';", source: "'ab', 'ab'" },
    sourceDocs: [D.tdUnion],
    targets: {
      snowflake: {
        behavior: 'Not documented by Snowflake. Values are expected to keep their full length.',
        result: "'ab', 'abcdef'",
        fix: 'Cast the first SELECT to the intended width: CAST(x AS VARCHAR(n)).',
        // Not verified: the Snowflake side is undocumented. Run the example on Snowflake before setting true.
        docs: [D.sfSetOps], verified: false,
      },
      databricks: DB.unionWidth,
      bigquery: BQ.unionWidth,
    },
    detect(ctx) {
      const out: Hit[] = [];
      ctx.sql.forEach((t) => {
        if (t.u === 'UNION') out.push({ line: t.line, confidence: 'check', why: 'If later SELECTs return longer strings than the first, Teradata truncated them.' });
      });
      return out;
    },
  },
  {
    id: 'TD08', source: 'teradata', title: 'SAMPLE n means rows, not percent', severity: 'wrong-rows',
    sourceBehavior: 'SAMPLE 100 returns 100 rows; SAMPLE 0.1 returns 10% of rows.',
    example: { sql: 'SELECT * FROM orders SAMPLE 100;  -- 1,000 rows', source: '100 rows' },
    sourceDocs: [D.tdSample],
    targets: {
      snowflake: {
        behavior: 'SAMPLE (100) means each row has a 100% chance: every row.',
        result: '1,000 rows',
        fix: 'SAMPLE (100 ROWS) for a row count; SAMPLE (10) for 10 percent.',
        docs: [D.sfSample], verified: true,
      },
      databricks: DB.sample,
      bigquery: BQ.sample,
    },
    detect(ctx) {
      const out: Hit[] = [];
      const toks = ctx.sql;
      toks.forEach((t, i) => {
        const n = toks[i + 1];
        if (t.u !== 'SAMPLE' || n?.t !== 'num') return;
        const frac = /\./.test(n.v);
        out.push({ line: t.line, confidence: 'certain', why: frac ? `SAMPLE ${n.v} is a fraction (${Number(n.v) * 100}%): Snowflake wants a percent, SAMPLE (${Number(n.v) * 100}).` : `SAMPLE ${n.v} is ${n.v} rows: write SAMPLE (${n.v} ROWS).` });
      });
      return out;
    },
  },
  {
    id: 'TD09', source: 'teradata', title: 'NULLs sort first', severity: 'wrong-rows',
    sourceBehavior: 'NULLs sort as the lowest value: first in ascending order.',
    example: { sql: 'SELECT d FROM t ORDER BY d;  -- d = NULL, 2026-01-05', source: 'NULL, 2026-01-05' },
    sourceDocs: [D.tdNulls],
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
    detect: (ctx) => nullOrdering(ctx, 'teradata'),
  },
  {
    id: 'TD10', source: 'teradata', title: 'Uniqueness not enforced', severity: 'wrong-rows',
    sourceBehavior: 'PRIMARY KEY, UNIQUE and UNIQUE PRIMARY INDEX reject duplicates.',
    example: { sql: 'INSERT INTO customers (id) VALUES (1), (1);', source: 'Error: duplicate' },
    sourceDocs: [D.tdUnique],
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
];
