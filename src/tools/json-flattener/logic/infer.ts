// Infers a schema tree from sample records. Pure.
import { isNum, isObj, toJsonText, type JValue } from './json';

export type Seg = string | null; // an object key, or null for "each element of the array"
export type Kind = 'string' | 'integer' | 'number' | 'boolean' | 'null' | 'object' | 'array';
/** object / array: has children. leaf: a scalar column. json: kept as JSON text (mixed containers, or too deep). */
export type Role = 'object' | 'array' | 'leaf' | 'json';
export type SqlType = 'bigint' | 'double' | 'boolean' | 'string';

export type Node = {
  id: string;
  segs: Seg[]; // from the record root
  kinds: Partial<Record<Kind, number>>;
  seen: number; // times present (JSON null included)
  of: number; // times it could have been present (its parent was an object, or the array's elements)
  nulls: number;
  examples: string[]; // up to 3 distinct
  bigint: boolean; // an integer beyond ±(2^53 − 1): JavaScript numbers would change it
  arr?: { min: number; max: number; sum: number; count: number };
  children: Node[]; // object keys in first-seen order, or the one element node of an array
  capped: boolean; // deeper than MAX_DEPTH: kept as JSON text
};

export const MAX_DEPTH = 10;
export const SPARSE = 0.05;
const SAFE = 2n ** 53n - 1n;
const SIMPLE_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;

const kindOf = (v: JValue): Kind =>
  v === null ? 'null' : typeof v === 'string' ? 'string' : typeof v === 'boolean' ? 'boolean' : Array.isArray(v) ? 'array' : isObj(v) ? 'object'
    : /[.eE]/.test(v.num) ? 'number' : 'integer';

/** A value as text, the way json_extract_string / JSON_VALUE / ::STRING print it: strings unquoted, containers as JSON. */
export const asText = (v: JValue | undefined): string | null =>
  v === undefined || v === null ? null : typeof v === 'string' ? v : typeof v === 'boolean' ? String(v) : isNum(v) ? v.num : toJsonText(v);

const newNode = (segs: Seg[]): Node => ({ id: JSON.stringify(segs), segs, kinds: {}, seen: 0, of: 0, nulls: 0, examples: [], bigint: false, children: [], capped: false });

export function inferSchema(records: JValue[]): Node {
  const root = newNode([]);
  const byKey = new Map<Node, Map<string, Node>>();
  const child = (n: Node, seg: Seg): Node => {
    let m = byKey.get(n);
    if (!m) byKey.set(n, (m = new Map()));
    const k = seg ?? '\u0000[]';
    let c = m.get(k);
    if (!c) { c = newNode([...n.segs, seg]); m.set(k, c); n.children.push(c); }
    return c;
  };

  const visit = (n: Node, v: JValue) => {
    n.seen++;
    const k = kindOf(v);
    n.kinds[k] = (n.kinds[k] ?? 0) + 1;
    if (v === null) n.nulls++;
    if (k === 'integer' && (v as { num: string }).num.length > 15) {
      const b = BigInt((v as { num: string }).num);
      if (b > SAFE || b < -SAFE) n.bigint = true;
    }
    if ((k === 'object' || k === 'array') && n.segs.length >= MAX_DEPTH) n.capped = true;
    else if (isObj(v)) {
      for (const [key, x] of v) visit(child(n, key), x);
    } else if (Array.isArray(v)) {
      const a = (n.arr ??= { min: Infinity, max: 0, sum: 0, count: 0 });
      a.min = Math.min(a.min, v.length); a.max = Math.max(a.max, v.length); a.sum += v.length; a.count++;
      const e = child(n, null);
      for (const x of v) visit(e, x);
    }
    const t = asText(v);
    if (t !== null && n.examples.length < 3 && !n.examples.includes(t)) n.examples.push(t.length > 60 ? `${t.slice(0, 57)}…` : t);
  };

  for (const r of records) visit(root, r);
  root.of = records.length;
  const setOf = (n: Node) => {
    for (const c of n.children) {
      c.of = c.segs.at(-1) === null ? c.seen : (n.kinds.object ?? 0);
      setOf(c);
    }
  };
  setOf(root);
  return root;
}

const has = (n: Node, ...ks: Kind[]) => ks.some((k) => (n.kinds[k] ?? 0) > 0);
const SCALARS: Kind[] = ['string', 'integer', 'number', 'boolean'];

export function roleOf(n: Node): Role {
  if (n.capped) return 'json';
  const obj = has(n, 'object'), arr = has(n, 'array'), scalar = has(n, ...SCALARS);
  if (obj && !arr && !scalar) return 'object';
  if (arr && !obj && !scalar) return 'array';
  if (obj || arr) return 'json';
  return 'leaf';
}

/** The type a leaf gets in SQL. Big integers and mixed types stay text, so nothing is rounded or fails to cast. */
export function sqlType(n: Node): SqlType {
  if (roleOf(n) !== 'leaf' || n.bigint) return 'string';
  const ks = SCALARS.filter((k) => has(n, k));
  if (ks.length === 1 && ks[0] === 'integer') return 'bigint';
  if (ks.length && ks.every((k) => k === 'integer' || k === 'number')) return 'double';
  if (ks.length === 1 && ks[0] === 'boolean') return 'boolean';
  return 'string';
}

export type Flag = 'mixed' | 'sparse' | 'bigint' | 'key' | 'deep';
export function flagsOf(n: Node): Flag[] {
  const out: Flag[] = [];
  const ks = (Object.keys(n.kinds) as Kind[]).filter((k) => k !== 'null').map((k) => (k === 'integer' ? 'number' : k));
  if (new Set(ks).size > 1) out.push('mixed');
  if (n.segs.length && n.of > 0 && n.seen / n.of < SPARSE) out.push('sparse');
  if (n.bigint) out.push('bigint');
  const last = n.segs.at(-1);
  if (typeof last === 'string' && !SIMPLE_KEY.test(last)) out.push('key');
  if (n.capped) out.push('deep');
  return out;
}

export const isSimpleKey = (k: string) => SIMPLE_KEY.test(k);

/** All nodes, depth first. */
export const walk = (n: Node): Node[] => [n, ...n.children.flatMap(walk)];
