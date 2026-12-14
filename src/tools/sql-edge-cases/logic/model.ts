// DuckDB's own parse tree (json_serialize_sql) → what the query reads: base tables, their columns and likely types,
// join keys, and the literal values each column is compared with. Pure.
/* eslint-disable @typescript-eslint/no-explicit-any -- the parse tree is DuckDB's JSON; nodes are read defensively */
export type N = any;

export type ColType = 'INTEGER' | 'BIGINT' | 'DECIMAL(12,2)' | 'DOUBLE' | 'VARCHAR' | 'DATE' | 'TIMESTAMP' | 'TIMESTAMPTZ' | 'BOOLEAN' | 'TIME';
export type Col = { name: string; type: ColType; typeFrom: 'ddl' | 'query' | 'name' | 'default' };
export type TableInfo = { key: string; schema: string; name: string; columns: Map<string, Col> };
export type ColKey = string; // "table key|column lower"

/** One SELECT block, its FROM aliases and its parent (for correlated references). */
export type Sel = { node: N; aliases: Map<string, string | null>; derived: Map<string, Sel>; parent: Sel | null; inCte: boolean; top: boolean };

export type Model = {
  sels: Sel[];
  tables: Map<string, TableInfo>;
  keyClasses: ColKey[][]; // columns that are compared for equality across tables
  pools: Map<ColKey, (string | number)[]>; // literal values a column is compared with
  relative: Set<ColKey>; // date/time columns compared with CURRENT_DATE, now() etc.
  anti: Set<ColKey>; // keys on the inner side of NOT IN / NOT EXISTS / LEFT JOIN … IS NULL: base data leaves some unmatched
  unsupported: string[];
  ddlTables: Set<string>;
  root: N;
  resolve: (sel: Sel, e: N) => { table: string; column: string } | null;
  tablesOf: (sel: Sel, alias: string) => string[]; // base tables behind a FROM alias (through CTEs and subqueries)
};

export const NO_LOCATION = 1e15;
const lower = (s: string) => s.toLowerCase();
export const colKey = (table: string, column: string) => `${table}|${lower(column)}`;
export const tableKey = (schema: string, name: string) => lower(schema ? `${schema}.${name}` : name);
export const isDateText = (s: string) => /^\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?)?$/.test(s);
export const AGGREGATES = new Set(['sum', 'avg', 'count', 'count_star', 'min', 'max', 'mean', 'median', 'string_agg', 'list', 'array_agg', 'any_value', 'first', 'last', 'stddev', 'variance']);
const NUMERIC_FNS = new Set(['sum', 'avg', 'round', '+', '-', '*', '/', '//', '%', 'abs', 'ln', 'log', 'sqrt', 'floor', 'ceil', 'mean', 'stddev']);
const NOW = new Set(['current_date', 'current_timestamp', 'now', 'today', 'get_current_timestamp', 'get_current_date', 'current_localtimestamp']);

/** Generic walk over expressions; nested queries are not entered (they are separate Sels). */
export function walk(v: N, visit: (e: N, parents: N[]) => void, parents: N[] = []): void {
  if (Array.isArray(v)) { for (const x of v) walk(x, visit, parents); return; }
  if (!v || typeof v !== 'object') return;
  const isExpr = typeof v.class === 'string';
  if (isExpr) visit(v, parents);
  const next = isExpr ? [...parents, v] : parents;
  for (const k of Object.keys(v)) {
    if (k === 'subquery' || k === 'node' || k === 'cte_map' || k === 'from_table' && !isExpr) continue;
    walk(v[k], visit, next);
  }
}

/** The expressions of one SELECT block (not its FROM subqueries). Join conditions are included. */
export function exprsOf(node: N): N[] {
  const out: N[] = [node.select_list, node.where_clause, node.group_expressions, node.having, node.qualify, node.modifiers];
  const joins = (t: N) => { if (t?.type === 'JOIN') { out.push(t.condition); joins(t.left); joins(t.right); } };
  joins(node.from_table);
  return out;
}

export const nowRef = (e: N) => (e?.class === 'COLUMN_REF' && e.column_names.length === 1 && NOW.has(lower(e.column_names[0]))) || (e?.class === 'FUNCTION' && NOW.has(lower(e.function_name)));

const constValue = (e: N): string | number | null | undefined => {
  if (e?.class === 'CONSTANT') return e.value?.is_null ? null : e.value?.value;
  if (e?.class === 'CAST' && e.child?.class === 'CONSTANT') return e.child.value?.is_null ? null : e.child.value?.value;
  return undefined;
};
export const constOf = constValue;
const constType = (e: N): string | undefined => (e?.class === 'CAST' ? e.cast_type?.id : e?.class === 'CONSTANT' ? e.value?.type?.id : undefined);

export function build(statement: N, ddl: Map<string, TableInfo>): Model {
  const m: Model = { sels: [], tables: new Map(), keyClasses: [], pools: new Map(), relative: new Set(), anti: new Set(), unsupported: [], ddlTables: new Set(ddl.keys()), resolve: () => null, tablesOf: () => [], root: statement.node };
  const ctes = new Set<string>();
  const signals = new Map<ColKey, ColType>();

  const table = (schema: string, name: string): string => {
    const key = tableKey(schema, name);
    if (!m.tables.has(key)) {
      const d = ddl.get(key) ?? (!schema ? undefined : ddl.get(lower(name)));
      m.tables.set(key, { key, schema, name, columns: new Map(d ? [...d.columns].map(([k, c]) => [k, { ...c }]) : []) });
    }
    return key;
  };

  const cteSel = new Map<string, Sel>();
  // Returns the block whose select list names the output columns (the left one of a set operation).
  const query = (node: N, parent: Sel | null, inCte: boolean, top: boolean): Sel | null => {
    if (!node) return null;
    for (const c of node.cte_map?.map ?? []) { ctes.add(lower(c.key)); const q = query(c.value?.query?.node, parent, true, false); if (q) cteSel.set(lower(c.key), q); }
    if (node.type === 'SET_OPERATION_NODE') { const l = query(node.left, parent, inCte, top); query(node.right, parent, inCte, top); return l; }
    if (node.type === 'RECURSIVE_CTE_NODE' || node.type === 'CTE_NODE') { query(node.left, parent, inCte, false); query(node.right, parent, inCte, false); return query(node.query ?? node.child, parent, inCte, top); }
    if (node.type !== 'SELECT_NODE') { m.unsupported.push(`${String(node.type).toLowerCase().replace(/_/g, ' ')}`); return null; }
    const sel: Sel = { node, aliases: new Map(), derived: new Map(), parent, inCte, top };
    m.sels.push(sel);
    const from = (t: N) => {
      if (!t) return;
      switch (t.type) {
        case 'BASE_TABLE': {
          if (t.catalog_name) m.unsupported.push(`three-part table name ${t.catalog_name}.${t.schema_name}.${t.table_name}`);
          if (!t.schema_name && ctes.has(lower(t.table_name))) { const a = lower(t.alias || t.table_name); sel.aliases.set(a, null); const c = cteSel.get(lower(t.table_name)); if (c) sel.derived.set(a, c); break; }
          sel.aliases.set(lower(t.alias || t.table_name), table(t.schema_name ?? '', t.table_name));
          break;
        }
        case 'JOIN': from(t.left); from(t.right); break;
        case 'SUBQUERY': { const a = lower(t.alias || ''); sel.aliases.set(a, null); const q = query(t.subquery?.node, sel, inCte, false); if (q) sel.derived.set(a, q); break; }
        case 'EMPTY': case 'EXPRESSION_LIST': break;
        default: m.unsupported.push(`${String(t.type).toLowerCase().replace(/_/g, ' ')} in FROM${t.function?.function_name ? ` (${t.function.function_name})` : ''}`);
      }
    };
    from(node.from_table);
    // Nested subqueries in expressions see this block's aliases.
    walk(exprsOf(node), (e) => { if (e.class === 'SUBQUERY') query(e.subquery?.node, sel, inCte, false); });
    return sel;
  };
  query(statement.node, null, false, true);

  // Column references → base table columns.
  // A column of a CTE or subquery: follow its select list to a base column (computed columns resolve to nothing).
  const through = (d: Sel, col: string, depth: number): { table: string; column: string } | null => {
    const items: N[] = d.node.select_list ?? [];
    const named = items.find((x) => lower(x.alias || (x.class === 'COLUMN_REF' ? x.column_names[x.column_names.length - 1] : '')) === lower(col));
    if (named) return named.class === 'COLUMN_REF' ? resolve(d, named, depth + 1) : null;
    return items.some((x) => x.class === 'STAR') ? resolve(d, { class: 'COLUMN_REF', column_names: [col] }, depth + 1) : null;
  };
  const resolve = (sel: Sel, e: N, depth = 0): { table: string; column: string } | null => {
    if (e?.class !== 'COLUMN_REF' || depth > 8) return null;
    const names: string[] = e.column_names;
    const col = names[names.length - 1];
    if (names.length >= 2) {
      const alias = lower(names[names.length - 2]);
      for (let s: Sel | null = sel; s; s = s.parent) if (s.aliases.has(alias)) { const t = s.aliases.get(alias); const d = s.derived.get(alias); return t ? { table: t, column: col } : d ? through(d, col, depth) : null; }
      return null;
    }
    if (NOW.has(lower(col))) return null;
    // ORDER BY revenue: an output alias, not a table column.
    const out = (sel.node.select_list ?? []).find((x: N) => x.alias && lower(x.alias) === lower(col));
    if (out && !(out.class === 'COLUMN_REF' && lower(out.column_names[out.column_names.length - 1]) === lower(col))) return out.class === 'COLUMN_REF' ? resolve(sel, out, depth + 1) : null;
    for (let s: Sel | null = sel; s; s = s.parent) {
      if (s.aliases.size === 1 && s.derived.size === 1) return through([...s.derived.values()][0], col, depth);
      const bases = [...s.aliases.values()];
      const real = bases.filter((x): x is string => !!x);
      if (!real.length) { if (bases.length) return null; continue; }
      const withDdl = real.find((t) => m.ddlTables.has(t) && m.tables.get(t)!.columns.has(lower(col)));
      if (withDdl) return { table: withDdl, column: col };
      const known = real.find((t) => m.tables.get(t)!.columns.has(lower(col)));
      if (known) return { table: known, column: col };
      if (real.length === 1 || bases.length === real.length) return { table: real[0], column: col }; // shortcut: an unqualified column with several tables goes to the first
      return null;
    }
    return null;
  };
  m.resolve = resolve;
  const tablesOf = (sel: Sel, alias: string, depth = 0): string[] => {
    const t = sel.aliases.get(alias), d = sel.derived.get(alias);
    if (t) return [t];
    if (!d || depth > 8) return [];
    return [...d.aliases.keys()].flatMap((a) => tablesOf(d, a, depth + 1));
  };
  m.tablesOf = tablesOf;

  const add = (r: { table: string; column: string }, type?: ColType) => {
    const t = m.tables.get(r.table)!;
    const k = lower(r.column);
    if (!t.columns.has(k)) t.columns.set(k, { name: r.column, type: 'VARCHAR', typeFrom: 'default' });
    const named = byName(r.column);
    if (type === 'INTEGER' && named === 'DECIMAL(12,2)') type = named; // "amount > 0": the literal says nothing about decimals
    if (type === 'DATE' && (named === 'TIMESTAMP' || named === 'TIMESTAMPTZ')) type = named; // "event_ts >= CURRENT_DATE"
    if (type && t.columns.get(k)!.typeFrom !== 'ddl' && !signals.has(colKey(r.table, r.column))) signals.set(colKey(r.table, r.column), type);
  };
  const pool = (r: { table: string; column: string }, v: string | number) => {
    if (v === 0) return; // "> 0" is a sign check (SQL-022), not a value to hit
    const k = colKey(r.table, r.column);
    const p = m.pools.get(k) ?? [];
    if (!p.includes(v) && p.length < 6) p.push(v);
    m.pools.set(k, p);
  };
  const literalType = (e: N): ColType | undefined => {
    const t = constType(e), v = constValue(e);
    if (t === 'DATE') return 'DATE';
    if (t === 'TIMESTAMP' || t === 'TIMESTAMP WITH TIME ZONE') return 'TIMESTAMP';
    if (typeof v === 'string' && isDateText(v)) return v.length > 10 ? 'TIMESTAMP' : 'DATE';
    if (t === 'INTEGER' || t === 'BIGINT' || t === 'HUGEINT' || t === 'SMALLINT' || t === 'TINYINT') return 'INTEGER';
    if (t?.startsWith('DECIMAL') || t === 'DOUBLE' || t === 'FLOAT') return 'DECIMAL(12,2)';
    if (t === 'VARCHAR') return 'VARCHAR';
    if (t === 'BOOLEAN') return 'BOOLEAN';
    return undefined;
  };
  const union: [ColKey, ColKey][] = [];
  const weak = new Map<ColKey, ColType>();

  for (const sel of m.sels) {
    walk(exprsOf(sel.node), (e, parents) => {
      const r = resolve(sel, e);
      if (r) {
        const p = parents[parents.length - 1];
        const arg = (p?.class === 'FUNCTION' || p?.class === 'WINDOW') && (p.children ?? []).includes(e);
        const fn = arg ? lower(p.function_name ?? '') : '';
        if (p?.class === 'CAST') add(r, castType(p.cast_type?.id));
        else if (NUMERIC_FNS.has(fn)) { add(r); if (!byName(r.column)) weak.set(colKey(r.table, r.column), 'DECIMAL(12,2)'); }
        else add(r);
      }
      // col OP literal, literal OP col, col = col
      if (e.class === 'COMPARISON') {
        const l = resolve(sel, e.left), rr = resolve(sel, e.right);
        if (l && rr && e.type === 'COMPARE_EQUAL' && l.table !== rr.table) union.push([colKey(l.table, l.column), colKey(rr.table, rr.column)]);
        for (const [c, o] of [[l, e.right], [rr, e.left]] as const) {
          if (!c) continue;
          const v = constValue(o);
          if (v !== undefined && v !== null) { add(c, literalType(o)); pool(c, v as string | number); }
          if (nowRef(o) || (o?.class === 'FUNCTION' && (o.children ?? []).some(nowRef))) { add(c, 'DATE'); m.relative.add(colKey(c.table, c.column)); }
        }
      }
      if (e.class === 'BETWEEN') {
        const c = resolve(sel, e.input);
        if (c) for (const b of [e.lower, e.upper]) { const v = constValue(b); if (v !== undefined && v !== null) { add(c, literalType(b)); pool(c, v as string | number); } }
      }
      if (e.type === 'COMPARE_IN' || e.type === 'COMPARE_NOT_IN') {
        const c = resolve(sel, e.children?.[0]);
        if (c) for (const x of e.children.slice(1)) { const v = constValue(x); if (v !== undefined && v !== null) { add(c, literalType(x)); pool(c, v as string | number); } }
      }
      if (e.class === 'FUNCTION' && ['~~', '!~~', '~~*', '!~~*', 'like', 'ilike', 'prefix', 'starts_with', 'contains'].includes(lower(e.function_name))) {
        const c = resolve(sel, e.children?.[0]), v = constValue(e.children?.[1]);
        if (c && typeof v === 'string') { add(c, 'VARCHAR'); pool(c, v.replace(/%/g, 'x').replace(/_/g, 'y')); }
      }
      if (e.class === 'SUBQUERY' && e.subquery_type === 'EXISTS' && parents[parents.length - 1]?.type === 'OPERATOR_NOT') {
        const inner = m.sels.find((s) => s.node === e.subquery?.node);
        if (inner) walk(inner.node.where_clause, (x) => {
          if (x.class !== 'COMPARISON' || x.type !== 'COMPARE_EQUAL') return;
          for (const side of [x.left, x.right]) { const r = side?.class === 'COLUMN_REF' && side.column_names.length >= 2 && inner.aliases.has(lower(side.column_names[side.column_names.length - 2])) ? resolve(inner, side) : null; if (r) m.anti.add(colKey(r.table, r.column)); }
        });
      }
      if (e.type === 'OPERATOR_IS_NULL' && sel.node.from_table?.type === 'JOIN') { const r = resolve(sel, e.children?.[0]); if (r) m.anti.add(colKey(r.table, r.column)); }
      if (e.class === 'SUBQUERY' && e.subquery_type === 'ANY') {
        const outer = resolve(sel, e.child);
        const inner = m.sels.find((s) => s.node === e.subquery?.node);
        const first = e.subquery?.node?.select_list?.[0];
        const ir = inner && resolve(inner, first);
        if (outer && ir) {
          union.push([colKey(outer.table, outer.column), colKey(ir.table, ir.column)]);
          if (parents[parents.length - 1]?.type === 'OPERATOR_NOT') m.anti.add(colKey(ir.table, ir.column));
        }
      }
    });
    // USING (k): the same column in the two sides' tables.
    const using = (t: N) => {
      if (t?.type !== 'JOIN') return;
      using(t.left); using(t.right);
      for (const u of t.using_columns ?? []) {
        const sides = [t.left, t.right].map((x) => firstBase(x)).filter(Boolean) as string[];
        for (const s of sides) add({ table: s, column: u });
        if (sides.length === 2) union.push([colKey(sides[0], u), colKey(sides[1], u)]);
      }
    };
    const firstBase = (t: N): string | null => (t?.type === 'BASE_TABLE' ? sel.aliases.get(lower(t.alias || t.table_name)) ?? null : t?.type === 'JOIN' ? firstBase(t.left) : null);
    using(sel.node.from_table);
  }

  // Key classes (union-find).
  const parentOf = new Map<ColKey, ColKey>();
  const find = (k: ColKey): ColKey => { const p = parentOf.get(k) ?? k; if (p === k) return k; const r = find(p); parentOf.set(k, r); return r; };
  for (const [a, b] of union) parentOf.set(find(a), find(b));
  const classes = new Map<ColKey, ColKey[]>();
  for (const k of new Set(union.flat())) { const r = find(k); classes.set(r, [...(classes.get(r) ?? []), k]); }
  m.keyClasses = [...classes.values()];

  // Types: DDL > what the query says > the column name > VARCHAR. A key class shares one type.
  for (const t of m.tables.values()) {
    if (!t.columns.size) t.columns.set('id', { name: 'id', type: 'INTEGER', typeFrom: 'default' });
    for (const [k, c] of t.columns) {
      if (c.typeFrom === 'ddl') continue;
      const s = signals.get(colKey(t.key, k)) ?? (byName(c.name) ? undefined : weak.get(colKey(t.key, k)));
      if (s) { c.type = s; c.typeFrom = 'query'; continue; }
      const n = byName(c.name);
      if (n) { c.type = n; c.typeFrom = 'name'; }
    }
  }
  for (const cls of m.keyClasses) {
    const cols = cls.map((k) => { const [t, c] = k.split('|'); return m.tables.get(t)!.columns.get(c)!; });
    const best = cols.find((c) => c.typeFrom === 'ddl') ?? cols.find((c) => c.typeFrom === 'query') ?? cols.find((c) => c.typeFrom === 'name') ?? cols[0];
    for (const c of cols) if (c.typeFrom !== 'ddl') { c.type = best.type === 'DECIMAL(12,2)' ? 'INTEGER' : best.type; c.typeFrom = best.typeFrom; }
  }
  return m;
}

const castType = (id?: string): ColType | undefined =>
  id === 'DATE' ? 'DATE' : id === 'TIMESTAMP' ? 'TIMESTAMP' : id === 'INTEGER' || id === 'BIGINT' ? 'DECIMAL(12,2)' : id?.startsWith('DECIMAL') || id === 'DOUBLE' ? 'VARCHAR' : undefined;

export function byName(name: string): ColType | undefined {
  if (/(^|_)(id|key|qty|quantity|count|num|number|year|age|units)$|Id$/i.test(name)) return 'INTEGER';
  if (/amount|price|total|cost|revenue|balance|salary|fee|rate|discount|value$/i.test(name)) return 'DECIMAL(12,2)';
  if (/(_at|_ts|timestamp|time)$/i.test(name)) return 'TIMESTAMP';
  if (/(date|_dt|_day|^day)$/i.test(name)) return 'DATE';
  if (/^(is|has)_|_flag$|^active$/i.test(name)) return 'BOOLEAN';
  return undefined;
}
