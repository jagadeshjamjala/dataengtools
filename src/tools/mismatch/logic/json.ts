// JSON / NDJSON to a text table. Pure: no DOM, no DuckDB.
import type { Cell, Table } from './types';

type Ctx = { source?: string };

/**
 * Accepts an array of objects, a single object (one row), or one object per line (NDJSON). Nested objects become dotted columns
 * (customer.id); arrays stay as JSON text. Numbers keep their written form ("10.50", big ids) where the
 * browser supports JSON source text; otherwise they go through Number.
 */
export function parseJson(text: string, name: string): Table {
  const body = text.replace(/^﻿/, '').trim();
  if (!body) throw new Error('the file is empty');
  // Keep each number's source text, so scale and long ids survive (JSON.parse source access, ES2025).
  const reviver = function (this: unknown, _k: string, v: unknown, ctx?: Ctx) {
    return typeof v === 'number' && ctx?.source ? { __num: ctx.source } : v;
  } as (this: unknown, k: string, v: unknown) => unknown;
  let records: unknown[] | undefined;
  if (body.startsWith('[')) {
    const parsed = JSON.parse(body, reviver);
    if (!Array.isArray(parsed)) throw new Error('expected an array of objects');
    records = parsed;
  } else if ((records = singleObject(body, reviver))) {
    // A whole file that is one JSON object (often pretty-printed over many lines) is one row.
  } else {
    records = body.split(/\r?\n/).flatMap((line, i) => {
      if (!line.trim()) return [];
      try {
        return [JSON.parse(line, reviver)];
      } catch {
        throw new Error(`line ${i + 1} is not valid JSON. Expected an array of objects, or one object per line`);
      }
    });
  }
  const columns: string[] = [];
  const index = new Map<string, number>();
  const rows: Map<string, Cell>[] = records!.map((rec, i) => {
    if (!rec || typeof rec !== 'object' || Array.isArray(rec) || isNum(rec)) throw new Error(`record ${i + 1} is not an object`);
    const out = new Map<string, Cell>();
    flatten(rec as Record<string, unknown>, '', out);
    for (const k of out.keys()) if (!index.has(k)) index.set(k, columns.push(k) - 1);
    return out;
  });
  return { name, columns, rows: rows.length, data: columns.map((c) => rows.map((r) => (r.has(c) ? r.get(c)! : null))) };
}

function singleObject(body: string, reviver: (this: unknown, k: string, v: unknown) => unknown): unknown[] | undefined {
  if (!body.startsWith('{')) return undefined;
  try {
    const v = JSON.parse(body, reviver);
    return v && typeof v === 'object' && !Array.isArray(v) ? [v] : undefined;
  } catch {
    return undefined; // not one object: try one object per line
  }
}

const isNum = (v: unknown): v is { __num: string } => !!v && typeof v === 'object' && '__num' in v;

/** JSON text that keeps each number exactly as written in the source. */
function toJsonText(v: unknown): string {
  if (isNum(v)) return v.__num;
  if (Array.isArray(v)) return `[${v.map(toJsonText).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.entries(v).map(([k, x]) => `${JSON.stringify(k)}:${toJsonText(x)}`).join(',')}}`;
  return JSON.stringify(v ?? null);
}

/** Parses JSON text (e.g. a list column), keeping number source text where the browser supports it. */
export function parseValue(text: string): unknown {
  return JSON.parse(text, function (this: unknown, _k: string, v: unknown, ctx?: Ctx) {
    return typeof v === 'number' && ctx?.source ? { __num: ctx.source } : v;
  } as (this: unknown, k: string, v: unknown) => unknown);
}

/** One JSON object as flat column → cell pairs (nested objects become dotted names). */
export function flattenRecord(obj: Record<string, unknown>): Map<string, Cell> {
  const out = new Map<string, Cell>();
  flatten(obj, '', out);
  return out;
}

export const isPlainObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v) && !isNum(v);

function flatten(obj: Record<string, unknown>, prefix: string, out: Map<string, Cell>) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix + k;
    if (v === null || v === undefined) out.set(key, null);
    else if (isNum(v)) out.set(key, v.__num);
    else if (typeof v === 'number' || typeof v === 'boolean') out.set(key, String(v));
    else if (typeof v === 'string') out.set(key, v);
    else if (Array.isArray(v)) out.set(key, toJsonText(v));
    else flatten(v as Record<string, unknown>, `${key}.`, out);
  }
}
