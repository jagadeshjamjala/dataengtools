// JSON / NDJSON to a text table. Pure: no DOM, no DuckDB.
import type { Cell, Table } from './types';

/** A number as written in the source ("10.50", a 20-digit id). A class, so no value in the file can imitate it. */
class Num {
  constructor(readonly text: string) {}
}

/** JSON.parse that keeps each number's source text where the browser supports it (ES2025 source access). */
export function parseValue(text: string): unknown {
  return JSON.parse(text, function (_k: string, v: unknown, ctx?: { source?: string }) {
    return typeof v === 'number' ? new Num(ctx?.source ?? String(v)) : v;
  } as (this: unknown, k: string, v: unknown) => unknown);
}

export const isPlainObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Num);

/**
 * Accepts an array of objects, a single object (one row), or one object per line (NDJSON). Nested objects become
 * dotted columns (customer.id); arrays stay as JSON text.
 */
export function parseJson(text: string, name: string): Table {
  const body = text.replace(/^﻿/, '').trim();
  if (!body) throw new Error('the file is empty');
  let records: unknown[];
  if (body.startsWith('[')) {
    const parsed = parseValue(body);
    if (!Array.isArray(parsed)) throw new Error('expected an array of objects');
    records = parsed;
  } else {
    const whole = body.startsWith('{') ? tryParse(body) : undefined;
    // A whole file that is one JSON object (often pretty-printed over many lines) is one row; otherwise NDJSON.
    records = isPlainObject(whole)
      ? [whole]
      : body.split(/\r?\n/).flatMap((line, i) => {
          if (!line.trim()) return [];
          const v = tryParse(line);
          if (v === undefined) throw new Error(`line ${i + 1} is not valid JSON. Expected an array of objects, a single object, or one object per line`);
          return [v];
        });
  }
  const columns: string[] = [];
  const seen = new Set<string>();
  const rows = records.map((rec, i) => {
    if (!isPlainObject(rec)) throw new Error(`record ${i + 1} is not an object`);
    const row = flattenRecord(rec);
    for (const k of row.keys()) if (!seen.has(k)) { seen.add(k); columns.push(k); }
    return row;
  });
  return { name, columns, rows: rows.length, data: columns.map((c) => rows.map((r) => r.get(c) ?? null)) };
}

function tryParse(text: string): unknown {
  try {
    return parseValue(text);
  } catch {
    return undefined;
  }
}

/** JSON text that keeps each number exactly as written in the source. */
function toJsonText(v: unknown): string {
  if (v instanceof Num) return v.text;
  if (Array.isArray(v)) return `[${v.map(toJsonText).join(',')}]`;
  if (isPlainObject(v)) return `{${Object.entries(v).map(([k, x]) => `${JSON.stringify(k)}:${toJsonText(x)}`).join(',')}}`;
  return JSON.stringify(v ?? null);
}

/** One JSON object as flat column → cell pairs (nested objects become dotted names, lists stay JSON text). */
export function flattenRecord(obj: Record<string, unknown>, prefix = '', out = new Map<string, Cell>()): Map<string, Cell> {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix + k;
    if (v === null || v === undefined) out.set(key, null);
    else if (v instanceof Num) out.set(key, v.text);
    else if (typeof v === 'string') out.set(key, v);
    else if (typeof v === 'boolean') out.set(key, String(v));
    else if (Array.isArray(v)) out.set(key, toJsonText(v));
    else flattenRecord(v as Record<string, unknown>, `${key}.`, out);
  }
  return out;
}
