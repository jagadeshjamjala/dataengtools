// BigQuery side of each rule, shared by the Teradata and SQL Server rules. Checked in GoogleSQL docs 2026-12-12.
import type { Differs, Same } from './types';

const R = 'https://docs.cloud.google.com/bigquery/docs/reference/standard-sql';
const DOCS = {
  arithmetic: `${R}/operators#arithmetic_operators`,
  div: `${R}/mathematical_functions#div`,
  cast: `${R}/conversion_functions#cast`,
  floatLiteral: `${R}/lexical#floating_point_literals`,
  frame: `${R}/window-function-calls#def_window_spec`,
  createTable: `${R}/data-definition-language#create_table_statement`,
  collation: `${R}/collation-concepts#default_collation`,
  ci: `${R}/collation-concepts#unicode_collation`,
  compare: `${R}/operators#comparison_operators`,
  setops: `${R}/query-syntax#set_operators`,
  sample: `${R}/query-syntax#tablesample_operator`,
  nulls: `${R}/data-types#orderable_data_types`,
  keys: 'https://docs.cloud.google.com/bigquery/docs/primary-foreign-keys',
  length: `${R}/string_functions#length`,
  concat: `${R}/string_functions#concat`,
  dateDiff: `${R}/date_functions#date_diff`,
  extract: `${R}/date_functions#extract`,
};

export const BQ = {
  division: {
    behavior: 'INT64 / INT64 returns a FLOAT64.',
    result: '3.5',
    fix: 'DIV(a, b) keeps the source result (integer division); cast one side to NUMERIC if you wanted an exact fraction.',
    docs: [DOCS.arithmetic, DOCS.div], verified: true,
  },
  castInt: {
    behavior: 'CAST of a FLOAT64 to INT64 rounds to the closest integer, halfway cases away from zero. A literal like 1.6 is a FLOAT64.',
    result: '2',
    fix: 'TRUNC(x) before the cast: CAST(TRUNC(x) AS INT64).',
    docs: [DOCS.cast, DOCS.floatLiteral], verified: true,
  },
  windowFrame: {
    behavior: 'With ORDER BY and no frame, aggregates use RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW: a running total.',
    result: '1, 3, 6',
    fix: 'State the frame: ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING (Teradata result) or drop the ORDER BY.',
    docs: [DOCS.frame], verified: true,
  },
  setTable: {
    behavior: 'BigQuery has no SET tables: every row is kept.',
    result: '2 rows stored',
    fix: 'Dedupe explicitly when loading: SELECT DISTINCT, or QUALIFY ROW_NUMBER() ... = 1.',
    docs: [DOCS.createTable], verified: true,
  },
  caseCompare: {
    behavior: 'Comparisons are case-sensitive by default (binary collation).',
    result: '0 rows',
    fix: "UPPER() both sides, or COLLATE(x, 'und:ci').",
    docs: [DOCS.collation, DOCS.ci], verified: true,
  },
  trailingSpaces: {
    behavior: 'Strings are compared code point by code point, so trailing spaces count. No collation ignores them.',
    result: '0 rows',
    fix: 'RTRIM() both sides, or trim the data on load.',
    docs: [DOCS.compare, DOCS.collation], verified: true,
  },
  unionWidth: {
    behavior: 'STRING length parameters are not propagated, so values are expected to keep their full length.',
    result: "'ab', 'abcdef'",
    fix: 'Cast the first SELECT to the intended width if you relied on truncation.',
    // Not verified: the docs don't discuss string length in set operations.
    docs: [DOCS.setops], verified: false,
  },
  sample: { same: 'BigQuery has no SAMPLE n clause, so this fails loudly. TABLESAMPLE SYSTEM (n PERCENT) takes a percent only.', docs: [DOCS.sample] },
  nullsFirst: { same: 'BigQuery also sorts NULLs first in ascending order.', docs: [DOCS.nulls] },
  unique: {
    behavior: "BigQuery doesn't enforce primary and foreign keys (PRIMARY KEY ... NOT ENFORCED) and has no UNIQUE constraint.",
    result: '2 rows stored',
    fix: 'Add a duplicate test on the key after every load.',
    docs: [DOCS.keys, DOCS.createTable], verified: true,
  },
  len: { same: 'BigQuery has no LEN function, so this fails loudly. Write LENGTH(RTRIM(x)) to keep the source result.', docs: [DOCS.length] },
  concatNull: {
    behavior: 'CONCAT returns NULL if any argument is NULL.',
    result: 'NULL',
    fix: "COALESCE(x, '') around each argument that can be NULL.",
    docs: [DOCS.concat], verified: true,
  },
  datediffWeek: { same: 'BigQuery has no DATEDIFF function, so this fails loudly. DATE_DIFF(end, start, WEEK) counts week boundaries with weeks starting on Sunday, like SQL Server.', docs: [DOCS.dateDiff] },
  weekday: { same: 'BigQuery has no DATEPART function, so this fails loudly. EXTRACT(DAYOFWEEK FROM d) returns Sunday = 1 ... Saturday = 7, like the SQL Server default.', docs: [DOCS.extract] },
} satisfies Record<string, Differs | Same>;
