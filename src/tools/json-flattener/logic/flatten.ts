// Turns the chosen leaves and exploded arrays into columns, and records into flat rows. Pure.
// The SQL generators (sql.ts) build from the same Plan, and a test runs the DuckDB SQL against these rows.
import type { JValue } from './json';
import { asText, roleOf, sqlType, walk, type Node, type Seg, type SqlType } from './infer';
import { isObj } from './json';

/** An exploded array: each element becomes a row. `rel` is the array's path from its scope (the record or an element). */
export type Explode = { node: Node; parent: Explode | null; rel: string[]; alias: string; children: Explode[] };
export type Column = { node: Node; name: string; type: SqlType; scope: Explode | null; rel: string[] };
export type Plan = { columns: Column[]; explodes: Explode[]; outer: boolean };
export type Choice = { selected: Set<string>; exploded: Set<string>; outer: boolean };

/** Leaves checked by default: every scalar and mixed value, and arrays (kept as JSON text until exploded). */
export function defaultChoice(root: Node): Choice {
  const selected = new Set(walk(root).filter((n) => roleOf(n) !== 'object').map((n) => n.id));
  return { selected, exploded: new Set(), outer: true };
}

/** Whether an array can be exploded: only arrays (or null) at that path, so every engine expands it the same way. */
export const canExplode = (n: Node) => roleOf(n) === 'array';

// Words a column alias can't be bare in at least one dialect. Aliases that hit one get a trailing _ instead of quotes,
// so every alias is plain letters, digits and _ (src/lib/sqlName.ts) in every dialect.
const RESERVED = new Set(('all and any array as asc between by case cast check collate column constraint create cross current current_date ' +
  'current_time current_timestamp current_user default desc distinct else end except exists false fetch for foreign from full grant group ' +
  'having if ilike in inner intersect interval into is join lateral left like limit natural not null of on or order outer over partition ' +
  'primary qualify range references right rows select set some table then to true union unique unnest using values when where window with').split(' '));

export const snake = (segs: Seg[]) => {
  const s = segs.filter((k): k is string => k !== null).join('_')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  const base = s || 'value';
  return /^\d/.test(base) ? `c_${base}` : RESERVED.has(base) ? `${base}_` : base;
};

const unique = (used: Set<string>, name: string) => {
  let n = name, i = 2;
  while (used.has(n)) n = `${name}_${i++}`;
  used.add(n);
  return n;
};

export function plan(root: Node, choice: Choice): Plan {
  const columns: Column[] = [];
  const explodes: Explode[] = [];
  const names = new Set<string>(), aliases = new Set<string>();
  const go = (n: Node, scope: Explode | null, rel: string[]) => {
    const role = roleOf(n);
    if (role === 'object') return n.children.forEach((c) => go(c, scope, [...rel, c.segs.at(-1) as string]));
    if (role === 'array' && choice.exploded.has(n.id)) {
      const e: Explode = { node: n, parent: scope, rel, alias: unique(aliases, `e_${snake(n.segs)}`.slice(0, 40)), children: [] };
      (scope ? scope.children : explodes).push(e);
      return go(n.children[0], e, []);
    }
    if (choice.selected.has(n.id)) columns.push({ node: n, name: unique(names, snake(n.segs)), type: role === 'leaf' ? sqlType(n) : 'string', scope, rel });
  };
  go(root, null, []);
  return { columns, explodes, outer: choice.outer };
}

const at = (v: JValue | undefined, rel: string[]): JValue | undefined => {
  for (const k of rel) { if (!v || !isObj(v)) return undefined; v = v.get(k); }
  return v;
};

type Partial = Map<Column, string | null>;

/** The rows one record becomes. Exploded arrays under the same scope multiply (a cross product), as LATERAL joins do. */
export function flattenRecord(p: Plan, record: JValue): (string | null)[][] {
  const own = (scope: Explode | null, v: JValue | undefined): Partial =>
    new Map(p.columns.filter((c) => c.scope === scope).map((c) => [c, asText(at(v, c.rel))]));
  const expand = (scope: Explode | null, v: JValue | undefined, kids: Explode[]): Partial[] => {
    let rows: Partial[] = [own(scope, v)];
    for (const e of kids) {
      const arr = at(v, e.rel);
      const elems = Array.isArray(arr) ? arr : [];
      const sub = elems.length ? elems.flatMap((x) => expand(e, x, e.children)) : p.outer ? [new Map()] : [];
      rows = rows.flatMap((r) => sub.map((s) => new Map([...r, ...s])));
    }
    return rows;
  };
  return expand(null, record, p.explodes).map((r) => p.columns.map((c) => r.get(c) ?? null));
}

export type Preview = { rows: (string | null)[][]; total: number; perRecord: number };

/** The first `limit` rows, and how many rows the sample makes in all. */
export function preview(p: Plan, records: JValue[], limit = 50): Preview {
  const rows: (string | null)[][] = [];
  let total = 0;
  for (const r of records) {
    const out = flattenRecord(p, r);
    total += out.length;
    for (const row of out) if (rows.length < limit) rows.push(row);
  }
  return { rows, total, perRecord: records.length ? total / records.length : 0 };
}

export type Cross = { arrays: Explode[]; rows: number; example?: { lengths: number[]; rows: number } };

/** Sibling exploded arrays (same scope): every element of one is paired with every element of the other. */
export function crossProducts(p: Plan, records: JValue[]): Cross[] {
  const out: Cross[] = [];
  const check = (kids: Explode[]) => {
    if (kids.length > 1) {
      const c: Cross = { arrays: kids, rows: 0 };
      // Counted on the top-level records only when the siblings sit at the top; nested siblings count per element.
      const scopeValues = (scope: Explode | null): (JValue | undefined)[] => {
        if (!scope) return records;
        return scopeValues(scope.parent).flatMap((v) => { const a = at(v, scope.rel); return Array.isArray(a) ? a : []; });
      };
      for (const v of scopeValues(kids[0].parent)) {
        const lengths = kids.map((e) => { const a = at(v, e.rel); return Array.isArray(a) ? a.length : 0; });
        const rows = lengths.reduce((m, l) => m * (l || (p.outer ? 1 : 0)), 1);
        c.rows += rows;
        if (lengths.filter((l) => l > 1).length > 1 && (!c.example || rows > c.example.rows)) c.example = { lengths, rows };
      }
      out.push(c);
    }
    kids.forEach((k) => check(k.children));
  };
  check(p.explodes);
  return out;
}

