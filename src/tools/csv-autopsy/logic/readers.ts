// Reader code for this exact file: pandas, Polars, PySpark, DuckDB and Python csv. Pure.
// Option names checked 2026-12-13 in each reader's docs (READERS). The pandas, Polars, DuckDB and Python csv code was run on
// test files that day (pandas 3.1.2, Polars 2.2.0, DuckDB 2.0.1, Python 3.11); the PySpark code was not run.
import type { Report } from './analyze';

export type Reader = 'pandas' | 'polars' | 'pyspark' | 'duckdb' | 'python';
export const READERS: { id: Reader; name: string; docs: string }[] = [
  { id: 'pandas', name: 'pandas', docs: 'https://pandas.pydata.org/docs/reference/api/pandas.read_csv.html' },
  { id: 'polars', name: 'Polars', docs: 'https://docs.pola.rs/api/python/stable/reference/api/polars.read_csv.html' },
  { id: 'pyspark', name: 'PySpark', docs: 'https://spark.apache.org/docs/latest/sql-data-sources-csv.html' },
  { id: 'duckdb', name: 'DuckDB', docs: 'https://duckdb.org/docs/stable/data/csv/overview.html' },
  { id: 'python', name: 'Python csv', docs: 'https://docs.python.org/3/library/csv.html' },
];

const py = (s: string) => JSON.stringify(s); // a JSON string is a valid Python string literal
const sql = (s: string) => `'${s.replace(/'/g, "''")}'`;
const PY_LIMIT = 131072; // Python csv's default field size limit

function pyEncoding(r: Report) {
  if (r.encoding === 'utf-8') return r.bom ? 'utf-8-sig' : 'utf-8';
  if (r.encoding === 'windows-1252') return 'cp1252';
  return 'utf-16'; // Python's utf-16 codec reads the BOM to choose the byte order
}

export function readerCode(r: Report, reader: Reader, fileName = 'data.csv'): string {
  const { delimiter, quote } = r.dialect;
  const f = r.facts;
  const header = r.header !== null;
  const bad = f.malformed > 0;
  const lines: string[] = [];
  switch (reader) {
    case 'pandas': {
      const args = [py(fileName), `sep=${py(delimiter)}`, `encoding=${py(pyEncoding(r))}`];
      if (quote !== '"') args.push(`quotechar=${py(quote)}`);
      if (f.backslashEscapes) args.push(`escapechar="\\\\"`);
      if (!header) args.push('header=None');
      if (f.nullTokens.length) args.push(`na_values=${pyList(f.nullTokens)}`);
      args.push(`on_bad_lines="error"`);
      lines.push('import pandas as pd', '');
      if (bad) lines.push(`# ${f.malformed} malformed record(s): this stops at the first one. on_bad_lines="warn" skips and reports them instead.`);
      lines.push(`df = pd.read_csv(${args.join(',\n    ')})`);
      break;
    }
    case 'polars': {
      const utf16 = r.encoding.startsWith('utf-16');
      const src = utf16 ? `open(${py(fileName)}, encoding="utf-16").read().encode("utf-8")` : py(fileName);
      const args = [src, `separator=${py(delimiter)}`];
      if (quote !== '"') args.push(`quote_char=${py(quote)}`);
      if (!header) args.push('has_header=False');
      if (r.encoding === 'windows-1252') args.push(`encoding="windows-1252"`);
      if (f.nullTokens.length) args.push(`null_values=${pyList(f.nullTokens)}`);
      lines.push('import polars as pl', '');
      if (utf16) lines.push('# The Polars docs list UTF-8 and Windows-1252 encodings, not UTF-16: decode it in Python first.');
      if (f.backslashEscapes) lines.push('# The file uses \\" escapes; Polars reads standard doubled quotes (""). Fix the escapes first, or read with DuckDB.');
      if (bad) lines.push(`# ${f.malformed} malformed record(s): expect an error. truncate_ragged_lines=True only cuts records that are too long.`);
      lines.push(`df = pl.read_csv(${args.join(',\n    ')})`);
      break;
    }
    case 'pyspark': {
      const opts: [string, string][] = [['header', header ? 'true' : 'false'], ['sep', delimiter]];
      if (r.encoding !== 'utf-8') opts.push(['encoding', r.encoding === 'windows-1252' ? 'windows-1252' : 'UTF-16']);
      if (quote !== '"') opts.push(['quote', quote]);
      // Spark's default escape is a backslash; standard CSV doubles the quote instead.
      opts.push(['escape', f.backslashEscapes ? '\\' : quote]);
      if (f.multiline) opts.push(['multiLine', 'true']);
      if (f.nullTokens.length === 1) opts.push(['nullValue', f.nullTokens[0]]);
      opts.push(['mode', 'FAILFAST']);
      if (f.nullTokens.length > 1) lines.push(`# Several "no value" tokens (${f.nullTokens.join(', ')}); nullValue takes one. Map the others after reading.`);
      if (r.bom && r.encoding === 'utf-8') lines.push('# The file starts with a BOM: check the first column name has no invisible \\ufeff.');
      if (bad) lines.push(`# ${f.malformed} malformed record(s): FAILFAST stops on them. PERMISSIVE keeps them with nulls, DROPMALFORMED drops them.`);
      lines.push('df = (spark.read', ...opts.map(([k, v]) => `    .option(${py(k)}, ${py(v)})`), `    .csv(${py(fileName)}))`);
      break;
    }
    case 'duckdb': {
      const args = [sql(fileName), `delim = ${sql(delimiter)}`, `quote = ${sql(quote)}`, `escape = ${sql(f.backslashEscapes ? '\\' : quote)}`, `header = ${header}`];
      if (r.encoding.startsWith('utf-16')) args.push(`encoding = 'utf-16'`);
      if (r.encoding === 'windows-1252') args.push(`encoding = 'latin-1'`);
      if (f.nullTokens.length) args.push(`nullstr = [${['', ...f.nullTokens].map(sql).join(', ')}]`);
      if (bad) args.push('store_rejects = true');
      if (r.encoding === 'windows-1252') lines.push('-- DuckDB reads Latin-1, which differs from Windows-1252 in bytes 0x80-0x9F (\u20AC, curly quotes). Convert to UTF-8 first if those appear.');
      if (bad) lines.push(`-- ${f.malformed} malformed record(s) go to the reject_errors table: SELECT * FROM reject_errors;`);
      lines.push(`SELECT *\nFROM read_csv(${args.join(',\n    ')});`);
      break;
    }
    case 'python': {
      const args = ['f', `delimiter=${py(delimiter)}`];
      if (quote !== '"') args.push(`quotechar=${py(quote)}`);
      if (f.backslashEscapes) args.push('escapechar="\\\\"');
      lines.push('import csv', '');
      if (f.longestField > PY_LIMIT) lines.push(`csv.field_size_limit(${Math.ceil(f.longestField / 1024) * 1024})  # longest value: ${f.longestField} characters`);
      if (bad) lines.push(`# ${f.malformed} malformed record(s): csv.reader does not reject them. Check len(row) against the header.`);
      lines.push(`with open(${py(fileName)}, newline="", encoding=${py(pyEncoding(r))}) as f:`, `    rows = list(csv.reader(${args.join(', ')}))`);
      break;
    }
  }
  return lines.join('\n');
}

const pyList = (xs: string[]) => `[${xs.map(py).join(', ')}]`;
