// Paste-box detection: pure, no DOM. Returns ranked suggestions with a reason; never decides for the user.

import { parseRecords } from '../tools/json-flattener/logic/json';

export type Suggestion = { toolId: string; reason: string };
export type PasteInput = { text?: string; files?: { name: string }[] };

const TERADATA: [RegExp, string][] = [
  [/\bMULTISET\b/i, 'MULTISET'],
  [/\bVOLATILE\s+TABLE\b/i, 'VOLATILE TABLE'],
  [/(^|[\s;(])SEL\s/i, 'SEL'],
  [/\bZEROIFNULL\s*\(/i, 'ZEROIFNULL'],
  [/\bNOT\s+CASESPECIFIC\b/i, 'NOT CASESPECIFIC'],
];
// QUALIFY is deliberately absent: Snowflake, BigQuery and Databricks have it too.

const SQLSERVER: [RegExp, string][] = [
  [/\[dbo\]\./i, '[dbo].'],
  [/\bGETDATE\s*\(\s*\)/i, 'GETDATE()'],
  [/\bNOLOCK\b/i, 'NOLOCK'],
  [/\bSELECT\s+TOP\b/i, 'SELECT TOP'],
];

const BACKFILL: [RegExp, string][] = [
  [/\bairflow\b[^\n]*\bbackfill\b/i, 'an Airflow backfill command'],
  [/\bdbt\s+(run|build)\b/i, 'a dbt run/build command'],
];
const DATE = /\b\d{4}-\d{2}-\d{2}\b/g;
// An error or log: bounded name length, so a long word can't make the regex slow.
const ERROR = /Traceback \(most recent call last\)|\b[A-Z][A-Za-z]{0,60}(?:Error|Exception|Violation)\b|^(?:ERROR|FATAL):|SQL compilation error|\b(?:Database|Compilation|Runtime) Error\b|Broken DAG/m;
const CTE = /\bWITH\s+(RECURSIVE\s+)?[\w"`[\]]+\s*(\([^)]*\)\s*)?AS\s*\(/i;

const hits = (text: string, rules: [RegExp, string][]) => rules.filter(([re]) => re.test(text)).map(([, label]) => label);

/** Which source dialect the SQL looks like, if any. */
export function sqlDialect(text: string): 'teradata' | 'sqlserver' | null {
  return hits(text, TERADATA).length ? 'teradata' : hits(text, SQLSERVER).length ? 'sqlserver' : null;
}

/** Text that is JSON or NDJSON as a whole (SQL holding a JSON literal never starts with { or [). Capped so typing stays fast. */
function isJson(text: string): boolean {
  const t = text.trim();
  if (!/^[[{]/.test(t) || t.length > 2_000_000) return false;
  try { parseRecords(t, 1); return true; } catch { return false; }
}

const isDataFile = (name: string) => /\.(csv|parquet|json|ndjson|jsonl)$/i.test(name);

export function detect({ text = '', files = [] }: PasteInput): Suggestion[] {
  const out: Suggestion[] = [];

  if (files.length === 2 && files.every((f) => isDataFile(f.name))) {
    out.push({ toolId: 'mismatch', reason: 'Two data files: compare them and find out why they differ.' });
  }
  if (files.length === 1 && /\.(csv|tsv|psv)$/i.test(files[0].name)) {
    out.push({ toolId: 'csv-autopsy', reason: 'A CSV file: check it for broken records, quoting and encoding problems.' });
  }

  if (files.length && files.every((f) => /\.parquet$/i.test(f.name))) {
    out.push({ toolId: 'parquet-inspector', reason: `Parquet file${files.length > 1 ? 's' : ''}: see the schema, sizes, row groups and what will hurt downstream, from the footer only.` });
  }
  if (files.length === 1 && /\.(json|jsonl|ndjson)$/i.test(files[0].name)) {
    out.push({ toolId: 'json-flattener', reason: 'A JSON file: see its nested structure and flatten it into a table, with the SQL.' });
  }
  if (isJson(text)) out.push({ toolId: 'json-flattener', reason: 'Looks like JSON: flatten it into a table, with the SQL for your warehouse.' });

  const td = hits(text, TERADATA);
  const ms = hits(text, SQLSERVER);
  const check = 'Check it before moving to Snowflake, Databricks or BigQuery.';
  if (td.length) out.push({ toolId: 'migration-landmines', reason: `Looks like Teradata SQL (${td.join(', ')}). ${check}` });
  else if (ms.length) out.push({ toolId: 'migration-landmines', reason: `Looks like SQL Server SQL (${ms.join(', ')}). ${check}` });

  const bf = hits(text, BACKFILL);
  const dates = text.match(DATE) ?? [];
  if (bf.length) out.push({ toolId: 'backfill-planner', reason: `Found ${bf[0]}.` });
  else if (new Set(dates).size >= 2) out.push({ toolId: 'backfill-planner', reason: `Found two dates (${dates[0]}, ${dates[1]}).` });

  if ((text.match(/\bCREATE\s+(?:\w+\s+){0,4}TABLE\b/gi) ?? []).length >= 2) {
    out.push({ toolId: 'schema-drift', reason: 'Two table definitions: see what changed and what it breaks.' });
  }

  const err = ERROR.exec(text);
  if (err) out.push({ toolId: 'error-translator', reason: `Looks like an error message (${err[0].slice(0, 40)}).` });

  if (!td.length && !ms.length && CTE.test(text)) {
    out.push({ toolId: 'sql-flow-diagram', reason: 'SQL with CTEs: see how the steps connect.' });
    out.push({ toolId: 'migration-landmines', reason: 'Migrating this SQL? Check it for silent result changes.' });
  }

  return out;
}
