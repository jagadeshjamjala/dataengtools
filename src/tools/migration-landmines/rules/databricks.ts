// Databricks side of each rule, shared by the Teradata and SQL Server rules. Checked in Databricks SQL docs 2026-12-12.
import type { Differs, Same } from './types';

const R = 'https://docs.databricks.com/aws/en/sql/language-manual';
const DOCS = {
  slash: `${R}/functions/slashsign#returns`,
  div: `${R}/functions/div`,
  cast: `${R}/functions/cast#numeric`,
  frame: `${R}/sql-ref-syntax-window-functions-frame#parameters`,
  createTable: `${R}/sql-ref-syntax-ddl-create-table-using`,
  collation: `${R}/sql-ref-collation#collation-names`,
  setops: `${R}/sql-ref-syntax-qry-select-setops#syntax`,
  sampling: `${R}/sql-ref-syntax-qry-select-sampling#syntax`,
  orderBy: `${R}/sql-ref-syntax-qry-select-orderby#parameters`,
  constraints: 'https://docs.databricks.com/aws/en/tables/constraints#declare-primary-key-foreign-key-and-unique-constraints',
  len: `${R}/functions/len#returns`,
  concat: `${R}/functions/concat`,
  datediff: `${R}/functions/datediff3#returns`,
  datePart: `${R}/functions/date_part#returns`,
};

export const DB = {
  division: {
    behavior: 'Integer / integer returns a DOUBLE.',
    result: '3.5',
    fix: 'a DIV b keeps the source result (the integral part); cast one side to DECIMAL if you wanted the fraction.',
    docs: [DOCS.slash, DOCS.div], verified: true,
  },
  castInt: { same: 'Casting a decimal to an integer truncates in Databricks too.', docs: [DOCS.cast] },
  windowFrame: {
    behavior: 'With ORDER BY and no frame, the frame is expected to end at the current row: a running total.',
    result: '1, 3, 6',
    fix: 'State the frame: ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING.',
    // Not verified: the docs give no default frame start. Run the example on Databricks before setting true.
    docs: [DOCS.frame], verified: false,
  },
  setTable: {
    behavior: 'Databricks has no SET tables: every row is kept.',
    result: '2 rows stored',
    fix: 'Dedupe explicitly when loading: SELECT DISTINCT, or QUALIFY ROW_NUMBER() ... = 1.',
    docs: [DOCS.createTable], verified: true,
  },
  caseCompare: {
    behavior: 'Comparisons are case-sensitive by default (UTF8_BINARY collation).',
    result: '0 rows',
    fix: 'UPPER() both sides, or COLLATE UTF8_LCASE on the Databricks column.',
    docs: [DOCS.collation], verified: true,
  },
  trailingSpaces: {
    behavior: 'Trailing spaces are significant unless the collation has the RTRIM modifier (Databricks Runtime 16.2+).',
    result: '0 rows',
    fix: 'RTRIM() both sides, or COLLATE UNICODE_RTRIM.',
    docs: [DOCS.collation], verified: true,
  },
  unionWidth: {
    behavior: 'STRING has no length, so values are expected to keep their full length.',
    result: "'ab', 'abcdef'",
    fix: 'Cast the first SELECT to the intended width if you relied on truncation.',
    // Not verified: the docs don't discuss string length in set operations.
    docs: [DOCS.setops], verified: false,
  },
  sample: { same: 'Databricks has no SAMPLE n clause, so this fails loudly. Write TABLESAMPLE (100 ROWS) for a row count.', docs: [DOCS.sampling] },
  nullsFirst: { same: 'Databricks also sorts NULLs first in ascending order.', docs: [DOCS.orderBy] },
  unique: {
    behavior: 'Primary key, foreign key and unique constraints are informational only and are not enforced.',
    result: '2 rows stored',
    fix: 'Add a duplicate test on the key after every load.',
    docs: [DOCS.constraints], verified: true,
  },
  len: {
    behavior: 'len counts trailing spaces.',
    result: '4',
    fix: 'len(rtrim(x)).',
    docs: [DOCS.len], verified: true,
  },
  concatNull: {
    behavior: 'concat is expected to return NULL when an argument is NULL; concat_ws skips NULLs.',
    result: 'NULL',
    fix: "COALESCE(x, '') around each argument that can be NULL.",
    // Not verified: the concat page doesn't say what a NULL argument does.
    docs: [DOCS.concat], verified: false,
  },
  datediffWeek: {
    behavior: 'DATEDIFF(WEEK, ...) counts whole elapsed weeks, not week boundaries crossed.',
    example: { sql: "SELECT DATEDIFF(week, '2026-01-03', '2026-01-04');  -- Sat to Sun", source: '1' },
    result: '0',
    fix: 'Count Sunday-start weeks like SQL Server: DATEDIFF(DAY, DATE_SUB(a, DAYOFWEEK(a) - 1), DATE_SUB(b, DAYOFWEEK(b) - 1)) DIV 7.',
    docs: [DOCS.datediff, DOCS.datePart], verified: true,
  },
  weekday: { same: 'weekday is not a Databricks date_part field, so DATEPART(weekday, ...) fails loudly. DAYOFWEEK returns Sunday = 1 ... Saturday = 7, like the SQL Server default.', docs: [DOCS.datePart] },
} satisfies Record<string, Differs | Same>;
