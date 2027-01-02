// One model for every schema source (DDL, JSON Schema, data), so the diff never cares where a schema came from.
import type { Cell } from '../../mismatch/logic/types';

export type Dialect = 'postgres' | 'snowflake' | 'bigquery' | 'databricks';
export const DIALECTS: { id: Dialect; name: string }[] = [
  { id: 'postgres', name: 'PostgreSQL' },
  { id: 'snowflake', name: 'Snowflake' },
  { id: 'bigquery', name: 'BigQuery' },
  { id: 'databricks', name: 'Databricks' },
];

export type Family = 'integer' | 'decimal' | 'float' | 'string' | 'boolean' | 'date' | 'time' | 'timestamp' | 'binary' | 'json' | 'struct' | 'array' | 'map' | 'unknown';

export type Field = {
  name: string;
  quoted?: boolean; // written as a quoted identifier in the DDL (its case and spelling are exact)
  path: string; // dotted from the root; array elements add "[]"
  family: Family;
  originalType: string;
  nullable: boolean | 'unknown';
  bits?: number; // integer and float width
  precision?: number; // decimal digits (undefined = unbounded or not stated)
  scale?: number;
  length?: number; // string length (undefined = unbounded or not stated)
  tz?: boolean; // timestamp: time zone aware
  defaultValue?: string;
  constraints: string[]; // 'primary key', 'unique', 'partition key'
  enumValues?: string[];
  position: number; // 0-based among its siblings
  children?: Field[]; // struct fields, or [element] for an array, [key, value] for a map
};

export type Format = 'ddl' | 'json-schema' | 'csv-data' | 'json-data';
export type Schema = {
  name: string;
  format: Format;
  dialect?: Dialect;
  fields: Field[];
  notes: string[]; // what was assumed or skipped while reading
  data?: { rows: number; columns: Map<string, Cell[]> }; // only when the schema was inferred from data
};

export const field = (f: Partial<Field> & Pick<Field, 'name' | 'path' | 'family' | 'originalType' | 'position'>): Field => ({
  nullable: true, constraints: [], ...f,
});

/** Every field with its descendants, depth first. */
export function walk(fields: Field[]): Field[] {
  return fields.flatMap((f) => [f, ...walk(f.children ?? [])]);
}

export function typeText(f: Field): string {
  const t = f.family;
  if (t === 'integer') return f.bits ? `integer (${f.bits}-bit)` : 'integer';
  if (t === 'decimal') return f.precision !== undefined ? `decimal(${f.precision},${f.scale ?? 0})` : 'decimal';
  if (t === 'float') return f.bits ? `float (${f.bits}-bit)` : 'float';
  if (t === 'string') return f.length !== undefined ? `string(${f.length})` : 'string';
  if (t === 'timestamp') return f.tz === undefined ? 'timestamp' : f.tz ? 'timestamp with time zone' : 'timestamp without time zone';
  if (t === 'array') return `array of ${f.children?.[0] ? typeText(f.children[0]) : 'unknown'}`;
  return t;
}
