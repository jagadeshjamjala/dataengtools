// Risk detection on the parse tree, plus for each risk the one change to the generated data that exposes it. Pure.
import { tokenize } from '../../migration-landmines/logic/tokenize';
import { addDays, type Dataset, type Value } from './data';
import { AGGREGATES, constOf, exprsOf, isDateText, NO_LOCATION, nowRef, walk, type Model, type N, type Sel } from './model';
import { RULE } from './rules';

export type Ref = { table: string; column: string };
export type Risk = {
  rule: string;
  title: string;
  severity: 'high' | 'medium' | 'low' | 'info';
  line: number | null; // 1-based line in the query
  detail: string;
  why: string;
  fix: string;
  /** Changes the base data to the edge case; returns what changed, in words. Absent: explanation only. */
  edit?: (d: Dataset) => string;
};

const lower = (s: string) => s.toLowerCase();
const loc = (e: N): number => {
  if (typeof e?.query_location === 'number' && e.query_location < NO_LOCATION) return e.query_location;
  let found = -1;
  walk(e?.children ?? e?.child ?? e?.left ?? [], (x) => { if (found < 0 && typeof x.query_location === 'number' && x.query_location < NO_LOCATION) found = x.query_location; });
  return found;
};
const name = (r: Ref, d?: Dataset) => `${d?.get(r.table)?.name ?? r.table.split('.').pop()}.${r.column}`;

// Edits ------------------------------------------------------------------------------------------------------------
const col = (d: Dataset, r: Ref) => { const t = d.get(r.table)!; return { t, i: t.columns.findIndex((c) => lower(c.name) === lower(r.column)) }; };
const addRow = (d: Dataset, table: string, set: [string, Value][], from = 0) => {
  const t = d.get(table)!;
  const row = [...(t.rows[from] ?? t.columns.map(() => null))];
  for (const [c, v] of set) row[t.columns.findIndex((x) => lower(x.name) === lower(c))] = v;
  t.rows.push(row);
  return t.rows.length;
};
const setCell = (d: Dataset, r: Ref, row: number, v: Value) => { const { t, i } = col(d, r); t.rows[row][i] = v; };
const getCell = (d: Dataset, r: Ref, row: number) => { const { t, i } = col(d, r); return t.rows[row]?.[i] ?? null; };
const show = (v: Value) => (v === null ? 'NULL' : typeof v === 'string' ? `'${v}'` : String(v));
const orphanKey = (v: Value): Value => (typeof v === 'number' ? 999 : typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? '1999-01-01' : 'NO_MATCH');

// Helpers over the tree -----------------------------------------------------------------------------------------------
type Join = { node: N; sel: Sel; type: string; left: Ref | null; right: Ref | null; rightTables: string[]; leftTables: string[] };

function tablesUnder(m: Model, sel: Sel, t: N): string[] {
  if (!t) return [];
  if (t.type === 'BASE_TABLE') return m.tablesOf(sel, lower(t.alias || t.table_name));
  if (t.type === 'SUBQUERY') return m.tablesOf(sel, lower(t.alias || ''));
  if (t.type === 'JOIN') return [...tablesUnder(m, sel, t.left), ...tablesUnder(m, sel, t.right)];
  return [];
}

function joins(m: Model): Join[] {
  const out: Join[] = [];
  for (const sel of m.sels) {
    const visit = (t: N) => {
      if (t?.type !== 'JOIN') return;
      visit(t.left); visit(t.right);
      const lt = tablesUnder(m, sel, t.left), rt = tablesUnder(m, sel, t.right);
      let left: Ref | null = null, right: Ref | null = null;
      walk(t.condition, (e) => {
        if (left || e.class !== 'COMPARISON' || e.type !== 'COMPARE_EQUAL') return;
        const a = m.resolve(sel, e.left), b = m.resolve(sel, e.right);
        if (!a || !b) return;
        if (lt.includes(a.table) && rt.includes(b.table)) { left = a; right = b; } else if (lt.includes(b.table) && rt.includes(a.table)) { left = b; right = a; }
      });
      if (!left && t.using_columns?.length && lt[0] && rt[0]) { left = { table: lt[lt.length - 1], column: t.using_columns[0] }; right = { table: rt[0], column: t.using_columns[0] }; }
      out.push({ node: t, sel, type: t.join_type, left, right, leftTables: lt, rightTables: rt });
    };
    visit(sel.node.from_table);
  }
  return out;
}

const fnName = (e: N) => lower(e?.function_name ?? '');
const isAgg = (e: N) => (e?.class === 'FUNCTION' || e?.class === 'AGGREGATE') && AGGREGATES.has(fnName(e));

export function detect(m: Model, sql: string, today: string): Risk[] {
  const out: Risk[] = [];
  const seen = new Set<string>();
  const lineAt = (offset: number) => (offset < 0 ? null : sql.slice(0, offset).split('\n').length);
  const add = (rule: string, location: number, detail: string, edit?: Risk['edit'], line = lineAt(location)) => {
    const k = `${rule}|${detail}`;
    if (seen.has(k)) return;
    seen.add(k);
    const r = RULE.get(rule)!;
    out.push({ rule, title: r.title, severity: r.severity, line, detail, why: r.why, fix: r.fix, edit });
  };
  const type = (r: Ref) => m.tables.get(r.table)?.columns.get(lower(r.column))?.type;
  const isText = (r: Ref | null) => !!r && type(r) === 'VARCHAR';
  const isNum = (r: Ref | null) => !!r && ['INTEGER', 'BIGINT', 'DECIMAL(12,2)', 'DOUBLE'].includes(type(r) ?? '');
  const isTime = (r: Ref | null) => !!r && ['DATE', 'TIMESTAMP', 'TIMESTAMPTZ'].includes(type(r) ?? '');

  // Joins: SQL-002 … SQL-006
  const js = joins(m);
  for (const j of js) {
    const { left, right } = j;
    if (!left || !right) continue;
    const at = loc(j.node.condition) >= 0 ? loc(j.node.condition) : loc(j.node);
    const on = `${name(left)} = ${name(right)}`;
    add('SQL-002', at, `${j.type} JOIN on ${on}.`, (d) => {
      addRow(d, left.table, [[left.column, null]]); addRow(d, right.table, [[right.column, null]]);
      return `Added a row with ${name(left, d)} NULL and a row with ${name(right, d)} NULL.`;
    });
    add('SQL-003', at, `${name(right)} may repeat for one ${name(left)}.`, (d) => {
      const k = getCell(d, right, 0); addRow(d, right.table, [], 0);
      return `${d.get(right.table)!.name} now has two rows for ${right.column} = ${show(k)}.`;
    });
    add('SQL-004', at, `Keys may repeat on both sides of ${on}.`, (d) => {
      const k = getCell(d, left, 0); addRow(d, left.table, [], 0); addRow(d, right.table, [], 0);
      return `Both ${d.get(left.table)!.name} and ${d.get(right.table)!.name} now have two rows for key ${show(k)} (2 × 2 = 4 matches).`;
    });
    if (j.type === 'INNER') add('SQL-005', at, `INNER JOIN on ${on}: unmatched ${d0(left)} rows are dropped.`, (d) => {
      const v = orphanKey(getCell(d, left, 0)); addRow(d, left.table, [[left.column, v]]);
      return `Added a row to ${d.get(left.table)!.name} with ${left.column} = ${show(v)}, which has no match in ${d.get(right.table)!.name}.`;
    });
    if (j.type === 'LEFT' || j.type === 'RIGHT') {
      const outer = j.type === 'LEFT' ? j.rightTables : j.leftTables;
      const keep = j.type === 'LEFT' ? left : right;
      const where = j.sel.node.where_clause;
      let hit: N = null;
      walk(where, (e, parents) => {
        if (hit) return;
        const r = m.resolve(j.sel, e);
        if (!r || !outer.includes(r.table)) return;
        if (parents.some((p) => p.type === 'OPERATOR_IS_NULL' || p.type === 'CONJUNCTION_OR' || p.type === 'OPERATOR_COALESCE')) return;
        hit = e;
      });
      if (hit) add('SQL-006', loc(hit), `WHERE uses ${name(m.resolve(j.sel, hit)!)} from the outer-joined side.`, (d) => {
        const v = orphanKey(getCell(d, keep, 0)); addRow(d, keep.table, [[keep.column, v]]);
        return `Added a row to ${d.get(keep.table)!.name} with no match (${keep.column} = ${show(v)}): the ${j.type} JOIN keeps it, the WHERE condition then removes it.`;
      });
    }
  }
  function d0(r: Ref) { return m.tables.get(r.table)?.name ?? r.table; }

  for (const sel of m.sels) {
    const node = sel.node;
    const hasJoin = node.from_table?.type === 'JOIN';
    const grouped = (node.group_expressions?.length ?? 0) > 0;
    let aggs: N[] = [];
    walk([node.select_list, node.having], (e) => { if (isAgg(e)) aggs.push(e); });
    aggs = aggs.filter(Boolean);

    // SQL-007 empty input, SQL-008 all NULL, SQL-020 grain, SQL-021 COUNT
    if (aggs.length) add('SQL-007', loc(aggs[0]), grouped ? 'GROUP BY with no input rows returns no rows.' : 'An aggregate without GROUP BY returns one row even with no input.', (d) => {
      for (const t of d.values()) t.rows = [];
      return 'Every table is empty.';
    });
    for (const a of aggs) {
      const f = fnName(a);
      const r = m.resolve(sel, a.children?.[0]);
      if (r && ['sum', 'avg', 'min', 'max', 'mean'].includes(f)) {
        add('SQL-008', loc(a), `${f.toUpperCase()}(${name(r)}).`, (d) => { for (let i = 0; i < d.get(r.table)!.rows.length; i++) setCell(d, r, i, null); return `Every ${name(r, d)} is NULL.`; });
        if (f === 'sum' || f === 'avg') add('SQL-022', loc(a), `${f.toUpperCase()}(${name(r)}) with zero and negative values.`, (d) => { setCell(d, r, 0, 0); setCell(d, r, 1, -Math.abs(Number(getCell(d, r, 1)) || 5)); return `${name(r, d)} is 0 in row 1 and negative in row 2.`; });
      }
      if (r && hasJoin && ['sum', 'avg', 'count'].includes(f)) {
        const j = js.find((x) => x.sel === sel && x.left && x.right && (x.leftTables.includes(r.table) || x.rightTables.includes(r.table)));
        if (j) {
          const other = j.leftTables.includes(r.table) ? j.right! : j.left!;
          add('SQL-020', loc(a), `${f.toUpperCase()}(${name(r)}) after joining ${d0(other)}.`, (d) => {
            const k = getCell(d, other, 0); addRow(d, other.table, [], 0);
            return `${d.get(other.table)!.name} now has two rows for ${other.column} = ${show(k)}, so that ${d.get(r.table)!.name} row is counted twice.`;
          });
        }
      }
      if (f === 'count_star' && js.some((j) => j.sel === sel && (j.type === 'LEFT' || j.type === 'RIGHT') && j.left && j.right)) {
        const j = js.find((x) => x.sel === sel && (x.type === 'LEFT' || x.type === 'RIGHT') && x.left && x.right)!;
        const keep = j.type === 'LEFT' ? j.left! : j.right!;
        add('SQL-021', loc(a), `COUNT(*) after a ${j.type} JOIN counts rows without a match.`, (d) => {
          const v = orphanKey(getCell(d, keep, 0)); addRow(d, keep.table, [[keep.column, v]]);
          return `Added a row to ${d.get(keep.table)!.name} with no match (${keep.column} = ${show(v)}).`;
        });
      } else if (f === 'count' && r && !a.distinct) {
        add('SQL-021', loc(a), `COUNT(${name(r)}) skips NULLs; COUNT(*) does not.`, (d) => { setCell(d, r, 0, null); return `${name(r, d)} is NULL in row 1.`; });
      }
    }

    // SQL-014 duplicate business keys: plain row output from one base table
    const distinct = (node.modifiers ?? []).some((x: N) => x.type === 'DISTINCT_MODIFIER');
    if (sel.top && !aggs.length && !grouped && !distinct && !node.qualify) {
      const keyRef = (node.select_list ?? []).map((e: N) => m.resolve(sel, e)).find((r: Ref | null) => r && /(^|_)(id|key|code|no|number)$|Id$/.test(r.column));
      const first = tablesUnder(m, sel, node.from_table)[0];
      if (keyRef) add('SQL-014', loc(node.select_list[0]), `${name(keyRef)} is returned once per source row.`, (d) => {
        const k = getCell(d, keyRef, 0); addRow(d, keyRef.table, [], 0);
        return `${d.get(keyRef.table)!.name} now has the row with ${keyRef.column} = ${show(k)} twice (a re-sent record).`;
      });
      else if (first && (node.select_list ?? []).some((e: N) => e.class === 'STAR')) add('SQL-014', loc(node.select_list[0]), `Rows of ${d0({ table: first, column: '' })} are returned as they are.`, (d) => { addRow(d, first, [], 0); return `${d.get(first)!.name} now has its first row twice.`; });
    }

    // SQL-012 order: LIMIT without ORDER BY, or ORDER BY with possible ties + LIMIT
    const order = (node.modifiers ?? []).find((x: N) => x.type === 'ORDER_MODIFIER');
    const limit = (node.modifiers ?? []).find((x: N) => x.type === 'LIMIT_MODIFIER' || x.type === 'LIMIT_PERCENT_MODIFIER');
    if (limit && !order) add('SQL-012', loc(limit.limit), 'LIMIT without ORDER BY: which rows come back is not defined.', (d) => {
      const t = tablesUnder(m, sel, node.from_table)[0];
      if (!t) return 'No table to reorder.';
      d.get(t)!.rows.reverse();
      return `The rows of ${d.get(t)!.name} are stored in the opposite order (as after a rewrite or a parallel scan).`;
    });
    if (limit && order) {
      const r = m.resolve(sel, order.orders?.[0]?.expression);
      if (r) add('SQL-012', loc(order.orders[0].expression), `ORDER BY ${name(r)} with LIMIT: ties make the cut arbitrary.`, (d) => { setCell(d, r, 1, getCell(d, r, 0)); setCell(d, r, 2, getCell(d, r, 0)); return `Rows 1–3 tie on ${name(r, d)}.`; });
      else add('SQL-012', loc(order.orders?.[0]?.expression), 'ORDER BY a computed value with LIMIT: if two rows tie on it, which one is kept is arbitrary.');
    }

    // Expressions
    walk(exprsOf(node), (e) => {
      const f = fnName(e);
      // SQL-001 NOT IN (subquery)
      if (e.type === 'OPERATOR_NOT' && e.children?.[0]?.class === 'SUBQUERY' && e.children[0].subquery_type === 'ANY') {
        const sq = e.children[0];
        const inner = m.sels.find((s) => s.node === sq.subquery?.node);
        const r = inner && m.resolve(inner, sq.subquery.node.select_list?.[0]);
        add('SQL-001', loc(e), r ? `NOT IN (SELECT ${name(r)} …).` : 'NOT IN over a subquery.', r ? (d) => { addRow(d, r.table, [[r.column, null]]); return `${d.get(r.table)!.name} has one extra row with ${r.column} NULL.`; } : undefined);
      }
      if (e.type === 'COMPARE_NOT_IN' && (e.children ?? []).slice(1).some((x: N) => x?.class === 'CONSTANT' && x.value?.is_null)) add('SQL-001', loc(e), 'NOT IN list contains NULL: it never returns rows.');
      // SQL-009 / SQL-010 division
      if (e.class === 'FUNCTION' && (f === '/' || f === '//')) {
        const [a, b] = e.children ?? [];
        const rb = m.resolve(sel, b), ra = m.resolve(sel, a);
        const bc = constOf(b);
        if (f === '/' && !(typeof bc === 'number' && bc !== 0)) {
          add('SQL-009', loc(e), rb ? `Division by ${name(rb)}.` : 'Division by an expression that can be 0.', rb ? (d) => { setCell(d, rb, 0, 0); return `${name(rb, d)} is 0 in row 1.`; } : undefined);
        }
        const intLike = (x: N, r: Ref | null) => (r ? ['INTEGER', 'BIGINT'].includes(type(r) ?? '') : x?.class === 'CONSTANT' && Number.isInteger(constOf(x)));
        if (f === '//') add('SQL-010', loc(e), '// is whole-number division in DuckDB; check it is meant.');
        else if (intLike(a, ra) && intLike(b, rb)) add('SQL-010', loc(e), `Both sides of this / are integers${m.ddlTables.size ? '' : ' (by name or usage; give DDL to be sure)'}.`);
      }
      // SQL-011 ranking ties, SQL-023 window frame
      if (e.class === 'WINDOW') {
        const r = m.resolve(sel, e.orders?.[0]?.expression);
        const parts: Ref[] = (e.partitions ?? []).map((p: N) => m.resolve(sel, p)).filter(Boolean);
        const tie = r ? (d: Dataset) => { for (const p of parts) setCell(d, p, 1, getCell(d, p, 0)); setCell(d, r, 1, getCell(d, r, 0)); return `Rows 1 and 2 tie on ${name(r, d)}${parts.length ? ` in the same ${parts.map((p) => p.column).join(', ')}` : ''}.`; } : undefined;
        if (['row_number', 'rank', 'dense_rank', 'ntile', 'percent_rank', 'cume_dist'].includes(f) && e.orders?.length) add('SQL-011', loc(e), `${f.toUpperCase()}() over ORDER BY ${r ? name(r) : '…'}.`, tie);
        if (['sum', 'avg', 'count', 'count_star', 'min', 'max', 'last_value', 'first_value', 'nth_value'].includes(f) && e.orders?.length && /RANGE$/.test(e.end ?? '')) add('SQL-023', loc(e), `${f.toUpperCase()}() OVER (… ORDER BY ${r ? name(r) : '…'}) uses the default RANGE frame.`, tie);
      }
      // Comparisons with literals: SQL-013, SQL-015, SQL-016, SQL-018, SQL-025
      if (e.class === 'COMPARISON' || e.class === 'BETWEEN' || e.type === 'COMPARE_IN' || (e.class === 'FUNCTION' && ['~~', 'like', 'prefix', 'starts_with'].includes(f))) {
        const c = e.class === 'BETWEEN' ? e.input : e.class === 'COMPARISON' ? (m.resolve(sel, e.left) ? e.left : e.right) : e.children?.[0];
        const other = e.class === 'COMPARISON' ? (c === e.left ? e.right : e.left) : e.class === 'BETWEEN' ? e.upper : e.children?.[1];
        const r = m.resolve(sel, c);
        const v = constOf(other);
        if (r && isTime(r) && (e.class === 'BETWEEN' || /LESSTHAN|GREATERTHAN/.test(e.type)) && typeof v === 'string' && isDateText(v)) {
          const upper = e.class === 'BETWEEN' ? (constOf(e.upper) as string) : v;
          const ts = type(r) !== 'DATE';
          add('SQL-013', loc(e), ts && upper.length === 10 ? `${name(r)} is a timestamp compared with the date '${upper}' (midnight).` : `${name(r)} compared with '${upper}': rows exactly on the bound.`, (d) => {
            setCell(d, r, 0, ts ? `${upper.slice(0, 10)} 15:30:00` : upper.slice(0, 10));
            setCell(d, r, 1, ts ? `${upper.slice(0, 10)} 00:00:00` : upper.slice(0, 10));
            return ts ? `${name(r, d)} is '${upper.slice(0, 10)} 15:30:00' in row 1 and exactly midnight in row 2.` : `${name(r, d)} is exactly '${upper.slice(0, 10)}' in rows 1 and 2.`;
          });
        }
        if (r && isText(r) && typeof v === 'string' && v && !isDateText(v)) {
          const target = String(v).replace(/%/g, 'x').replace(/_/g, 'y');
          const rowOf = (d: Dataset) => Math.max(0, d.get(r.table)!.rows.findIndex((x) => x[col(d, r).i] === target));
          const flip = target === target.toLowerCase() ? target.toUpperCase() : target.toLowerCase();
          if (flip !== target) add('SQL-015', loc(e), `${name(r)} compared with '${v}'.`, (d) => { const i = rowOf(d); setCell(d, r, i, flip); return `${name(r, d)} is '${flip}' instead of '${target}' in row ${i + 1}.`; });
          add('SQL-016', loc(e), `${name(r)} compared with '${v}'.`, (d) => { const i = rowOf(d); setCell(d, r, i, `${target} `); return `${name(r, d)} is '${target} ' (trailing space) in row ${i + 1}.`; });
        }
        if (r && isTime(r) && (nowRef(other) || (other?.class === 'FUNCTION' && (other.children ?? []).some(nowRef)) || (other?.class === 'SUBQUERY' && other.subquery_type === 'SCALAR'))) {
          add('SQL-025', loc(e), `${name(r)} is compared with ${other?.class === 'SUBQUERY' ? 'the latest value already loaded' : 'the current date'}.`, (d) => {
            const old = addDays(today, -40);
            addRow(d, r.table, [[r.column, type(r) === 'DATE' ? old : `${old} 12:00:00`]]);
            return `Added a row whose ${r.column} is ${old}: an event that arrived late, after its window was processed.`;
          });
        }
      }
      // SQL-018 empty string vs NULL
      if (e.type === 'OPERATOR_IS_NULL' || e.type === 'OPERATOR_IS_NOT_NULL' || e.type === 'OPERATOR_COALESCE' || ['ifnull', 'nullif', 'coalesce', 'nvl'].includes(f) || (e.class === 'COMPARISON' && [e.left, e.right].some((x: N) => constOf(x) === ''))) {
        const r = (e.children ?? [e.left, e.right]).map((x: N) => m.resolve(sel, x)).find((x: Ref | null) => x && isText(x));
        if (r) add('SQL-018', loc(e), `${name(r)}: '' and NULL are treated differently here.`, (d) => { setCell(d, r, 0, ''); setCell(d, r, 1, null); return `${name(r, d)} is '' in row 1 and NULL in row 2.`; });
      }
      // SQL-017 precision
      if ((e.class === 'FUNCTION' && ['round', 'floor', 'ceil', 'trunc'].includes(f)) || (e.class === 'CAST' && ['INTEGER', 'BIGINT'].includes(e.cast_type?.id)) || (e.class === 'COMPARISON' && e.type === 'COMPARE_EQUAL' && [e.left, e.right].some((x: N) => { const r = m.resolve(sel, x); return r && ['DOUBLE', 'DECIMAL(12,2)'].includes(type(r) ?? ''); }))) {
        const target = e.class === 'CAST' ? e.child : e.class === 'COMPARISON' ? (m.resolve(sel, e.left) ? e.left : e.right) : e.children?.[0];
        const r = m.resolve(sel, target);
        if (r && isNum(r)) add('SQL-017', loc(e), e.class === 'CAST' ? `CAST(${name(r)} AS ${e.cast_type.id}).` : e.class === 'COMPARISON' ? `Exact = on ${name(r)}.` : `${f.toUpperCase()}(${name(r)}).`, (d) => {
          setCell(d, r, 0, 2.5); setCell(d, r, 1, -2.5); if (d.get(r.table)!.rows[2]) setCell(d, r, 2, 0.125);
          return `${name(r, d)} is 2.5, -2.5 and 0.125 in rows 1–3 (halves).`;
        });
      }
      // SQL-022 zero / negative in a comparison with 0 or a ratio
      if (e.class === 'COMPARISON' && /GREATERTHAN|LESSTHAN/.test(e.type) && [e.left, e.right].some((x: N) => constOf(x) === 0)) {
        const r = m.resolve(sel, constOf(e.left) === 0 ? e.right : e.left);
        if (r && isNum(r)) add('SQL-022', loc(e), `${name(r)} compared with 0.`, (d) => { setCell(d, r, 0, 0); setCell(d, r, 1, -Math.abs(Number(getCell(d, r, 1)) || 5)); return `${name(r, d)} is 0 in row 1 and negative in row 2.`; });
      }
    });
  }

  // SQL-019 UNION
  const unions = (node: N): void => {
    if (!node) return;
    for (const c of node.cte_map?.map ?? []) unions(c.value?.query?.node);
    if (node.type !== 'SET_OPERATION_NODE') return;
    if (node.setop_type === 'UNION' && !node.setop_all) {
      const sel = m.sels.find((s) => s.node === firstSelect(node.left));
      const t = sel && tablesUnder(m, sel, sel.node.from_table)[0];
      add('SQL-019', -1, 'UNION (without ALL) removes duplicate rows.', t ? (d) => { addRow(d, t, [], 0); return `${d.get(t)!.name} now has its first row twice (two identical, legitimate records).`; } : undefined);
    }
    unions(node.left); unions(node.right);
  };
  const firstSelect = (n: N): N => (n?.type === 'SET_OPERATION_NODE' ? firstSelect(n.left) : n);
  unions(m.root);

  // SQL-024 AND/OR at one parenthesis level (the parse tree has no parentheses, so read the tokens)
  andOr(sql).forEach((line) => add('SQL-024', -1, `AND and OR at the same level without parentheses (line ${line}): AND is applied first.`, undefined, line));
  return out.sort((a, b) => SEV[a.severity] - SEV[b.severity] || a.rule.localeCompare(b.rule));
}

const SEV = { high: 0, medium: 1, low: 2, info: 3 };

/** Lines of the first OR in each parenthesis level that also holds an AND (BETWEEN … AND excluded). */
export function andOr(sql: string): number[] {
  const levels: { and: boolean; or: number; between: number }[] = [{ and: false, or: -1, between: 0 }];
  const out: number[] = [];
  const flush = (l: { and: boolean; or: number }) => { if (l.and && l.or >= 0 && !out.includes(l.or)) out.push(l.or); };
  for (const t of tokenize(sql)) {
    const top = levels[levels.length - 1];
    if (t.t === 'op' && t.v === '(') levels.push({ and: false, or: -1, between: 0 });
    else if (t.t === 'op' && t.v === ')') { if (levels.length > 1) flush(levels.pop()!); }
    else if (t.t !== 'word') continue;
    else if (t.u === 'BETWEEN') top.between++;
    else if (t.u === 'AND') { if (top.between) top.between--; else top.and = true; }
    else if (t.u === 'OR') { if (top.or < 0) top.or = t.line; }
    else if (['WHERE', 'HAVING', 'ON', 'WHEN', 'QUALIFY', 'SELECT', 'FROM', 'GROUP', 'ORDER', 'THEN', 'ELSE', 'JOIN', 'UNION', 'END'].includes(t.u)) {
      flush(top); Object.assign(top, { and: false, or: -1, between: 0 });
    }
  }
  levels.forEach(flush);
  return out;
}
