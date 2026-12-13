// Which kind of schema a text is, and reading it. Pure.
import { parseDdl } from './ddl';
import { inferCsv, inferJson } from './infer';
import { parseJsonSchema } from './jsonschema';
import type { Dialect, Format, Schema } from './model';

export const FORMAT_NAME: Record<Format, string> = { ddl: 'SQL DDL', 'json-schema': 'JSON Schema', 'csv-data': 'CSV data', 'json-data': 'JSON data' };

export function detectFormat(text: string, fileName = ''): Format {
  const ext = /\.([a-z]+)$/i.exec(fileName)?.[1]?.toLowerCase();
  if (ext === 'sql' || ext === 'ddl') return 'ddl';
  if (ext === 'csv' || ext === 'tsv' || ext === 'psv') return 'csv-data';
  if (ext === 'ndjson' || ext === 'jsonl') return 'json-data';
  const t = text.trimStart().slice(0, 20000);
  if (/^[[{]/.test(t)) return /"(\$schema|properties)"\s*:/.test(t) ? 'json-schema' : 'json-data';
  if (/\bCREATE\s+(?:\w+\s+){0,4}TABLE\b/i.test(t)) return 'ddl';
  return 'csv-data';
}

export function readSchema(text: string, format: Format, dialect: Dialect, name: string): Schema {
  if (!text.trim()) throw new Error('empty');
  switch (format) {
    case 'ddl': return parseDdl(text, dialect);
    case 'json-schema': return parseJsonSchema(text);
    case 'csv-data': return inferCsv(text, name);
    case 'json-data': return inferJson(text, name);
  }
}
