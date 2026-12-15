import { describe, expect, test } from 'vitest';
import { expectFindingsFile } from './helpers/findings';
import { andOr } from '../src/tools/sql-edge-cases/logic/detect';
import { broken, investigate, readDdl, sameRows, shrink, type Investigation, type Options } from '../src/tools/sql-edge-cases/logic/investigate';
import { problem, type Assertion } from '../src/tools/sql-edge-cases/logic/assert';
import { toSqlScript } from '../src/tools/sql-edge-cases/logic/export';
import { fileTable, MAX_FILE_ROWS, tableName, textColumnNotes } from '../src/tools/sql-edge-cases/logic/files';
import { loadText } from '../src/tools/data-quality/logic/load';
import { clone, parseCell, rng, type Dataset } from '../src/tools/sql-edge-cases/logic/data';
import { toJson, toMarkdown } from '../src/tools/sql-edge-cases/logic/report';
import { RULES } from '../src/tools/sql-edge-cases/logic/rules';
import { EXAMPLE_DDL, EXAMPLE_SQL } from '../src/tools/sql-edge-cases/fixtures/example';
import { nodeDb, sql as rawSql } from './helpers/duckdbNode';

// Real DuckDB-Wasm (the build the site ships) parses and runs every query here.
const TODAY = '2026-12-13';
type Done = Exclude<Investigation, { error: string }>;
const inv = async (sql: string, ddl = '', o: Options = {}) => { const r = await investigate(sql, ddl, 1, TODAY, nodeDb, o); if ('error' in r) throw new Error(r.error); return r as Done; };
const rules = async (sql: string, ddl = '') => (await inv(sql, ddl)).cases.map((c) => c.risk.rule);
const rowsOf = (r: Done['base']) => ('error' in r ? r.error : r.rows);

// Every rule: a query where it fires, and one where it stays quiet.
const CASES: Record<string, [fires: string, quiet: string]> = {
  'SQL-001': ['SELECT id FROM a WHERE id NOT IN (SELECT a_id FROM b)', 'SELECT id FROM a WHERE NOT EXISTS (SELECT 1 FROM b WHERE b.a_id = a.id)'],
  'SQL-002': ['SELECT a.x FROM a JOIN b ON a.k = b.k', 'SELECT a.x FROM a'],
  'SQL-003': ['SELECT a.x FROM a JOIN b ON a.k = b.k', 'SELECT a.x FROM a WHERE a.k > 1'],
  'SQL-004': ['SELECT a.x FROM a JOIN b ON a.k = b.k', 'SELECT x FROM a'],
  'SQL-005': ['SELECT a.x FROM a JOIN b ON a.k = b.k', 'SELECT a.x FROM a LEFT JOIN b ON a.k = b.k'],
  'SQL-006': ["SELECT a.x FROM a LEFT JOIN b ON a.k = b.k WHERE b.region = 'EU'", 'SELECT a.x FROM a LEFT JOIN b ON a.k = b.k WHERE b.k IS NULL'],
  'SQL-007': ['SELECT SUM(amount) FROM a', 'SELECT amount FROM a'],
  'SQL-008': ['SELECT SUM(amount) FROM a', 'SELECT COUNT(*) FROM a'],
  'SQL-009': ['SELECT amount / qty FROM a', 'SELECT amount / 2 FROM a'],
  'SQL-010': ['SELECT qty / units FROM a', 'SELECT amount / qty FROM a'],
  'SQL-011': ['SELECT id, ROW_NUMBER() OVER (PARTITION BY k ORDER BY created_at) FROM a', 'SELECT id, SUM(amount) OVER (PARTITION BY k) FROM a'],
  'SQL-012': ['SELECT id FROM a LIMIT 1', 'SELECT id FROM a'],
  'SQL-013': ["SELECT id FROM a WHERE created_at BETWEEN '2026-01-01' AND '2026-01-31'", "SELECT id FROM a WHERE status = 'x'"],
  'SQL-014': ['SELECT id, amount FROM a', 'SELECT k, SUM(amount) FROM a GROUP BY k'],
  'SQL-015': ["SELECT x FROM a WHERE status = 'paid'", "SELECT x FROM a WHERE lower(status) = 'paid' AND qty = 3"],
  'SQL-016': ["SELECT x FROM a WHERE status = 'paid'", 'SELECT x FROM a WHERE qty = 3'],
  'SQL-017': ['SELECT ROUND(amount, 1) FROM a', 'SELECT amount FROM a'],
  'SQL-018': ['SELECT x FROM a WHERE note IS NULL', 'SELECT x FROM a WHERE qty IS NULL'],
  'SQL-019': ['SELECT k FROM a UNION SELECT k FROM b', 'SELECT k FROM a UNION ALL SELECT k FROM b'],
  'SQL-020': ['SELECT a.k, SUM(a.amount) FROM a JOIN b ON a.k = b.k GROUP BY a.k', 'SELECT a.k, SUM(a.amount) FROM a GROUP BY a.k'],
  'SQL-021': ['SELECT a.k, COUNT(*) FROM a LEFT JOIN b ON a.k = b.k GROUP BY a.k', 'SELECT a.k, COUNT(*) FROM a GROUP BY a.k'],
  'SQL-022': ['SELECT x FROM a WHERE amount > 0', "SELECT x FROM a WHERE status = 'x'"],
  'SQL-023': ['SELECT SUM(amount) OVER (ORDER BY created_at) FROM a', 'SELECT SUM(amount) OVER (ORDER BY created_at ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) FROM a'],
  'SQL-024': ["SELECT x FROM a WHERE status = 'a' OR status = 'b' AND qty > 1", "SELECT x FROM a WHERE (status = 'a' OR status = 'b') AND qty > 1"],
  'SQL-025': ['SELECT x FROM a WHERE event_ts >= CURRENT_DATE - INTERVAL 1 DAY', "SELECT x FROM a WHERE event_ts >= '2026-01-01'"],
};

describe('every category fires on its pattern and stays quiet on the safe form', () => {
  for (const r of RULES) {
    test(r.id, async () => {
      expect(CASES[r.id], `${r.id} has no case`).toBeDefined();
      expect(await rules(CASES[r.id][0])).toContain(r.id);
      expect(await rules(CASES[r.id][1])).not.toContain(r.id);
    }, 20000);
  }
});

describe('the edge cases reproduce the behaviour (run in DuckDB)', () => {
  const caseOf = async (sql: string, rule: string, ddl = '') => { const r = await inv(sql, ddl); return { r, c: r.cases.find((x) => x.risk.rule === rule)! }; };
  test('NOT IN: one NULL in the subquery turns rows into no rows', async () => {
    const { r, c } = await caseOf('SELECT customer_id FROM customers WHERE customer_id NOT IN (SELECT customer_id FROM orders)', 'SQL-001');
    expect(rowsOf(r.base)).toHaveLength(2);
    expect(rowsOf(c.result!)).toEqual([]);
    expect(c.changed).toBe(true);
  });
  test('duplicate join key inflates a sum; many-to-many multiplies', async () => {
    const sql = 'SELECT SUM(o.amount) AS s, COUNT(*) AS n FROM orders o JOIN customers c ON o.customer_id = c.customer_id';
    const { r, c } = await caseOf(sql, 'SQL-003');
    const n = (x: Done['base']) => Number((rowsOf(x) as string[][])[0][1]);
    expect(n(c.result!)).toBe(n(r.base) + 1);
    const m = (await caseOf(sql, 'SQL-004')).c;
    expect(n(m.result!)).toBe(n(r.base) + 3); // key 1: 2 × 2 = 4 rows instead of 1
  });
  test('LEFT JOIN filtered in WHERE drops the unmatched row; INNER JOIN drops it too', async () => {
    const { r, c } = await caseOf("SELECT o.order_id FROM orders o LEFT JOIN customers c ON o.customer_id = c.customer_id WHERE c.region = 'EU'", 'SQL-006');
    expect(c.change).toMatch(/no match/);
    expect(rowsOf(c.result!)).toEqual(rowsOf(r.base));
  });
  test('empty input: aggregate without GROUP BY gives one row, with GROUP BY none', async () => {
    expect(rowsOf((await caseOf('SELECT COUNT(*), SUM(amount) FROM orders', 'SQL-007')).c.result!)).toEqual([['0', null]]);
    expect(rowsOf((await caseOf('SELECT k, SUM(amount) FROM orders GROUP BY k', 'SQL-007')).c.result!)).toEqual([]);
  });
  test('case and trailing space make a filter miss', async () => {
    const sql = "SELECT order_id FROM orders WHERE status = 'paid'";
    const base = (await inv(sql)).base;
    for (const rule of ['SQL-015', 'SQL-016']) expect((rowsOf((await caseOf(sql, rule)).c.result!) as unknown[]).length).toBe((rowsOf(base) as unknown[]).length - 1);
  });
  test('timestamp BETWEEN a date: the afternoon of the last day is left out', async () => {
    const { c } = await caseOf("SELECT order_id FROM orders WHERE order_ts BETWEEN '2026-01-01' AND '2026-01-31'", 'SQL-013', 'CREATE TABLE orders (order_id INTEGER, order_ts TIMESTAMP);');
    expect(c.change).toMatch(/2026-01-31 15:30:00/);
    expect(c.changed).toBe(true); // the afternoon row drops out
  });
  test('division by zero: DuckDB returns infinity or NULL, not an error (shown as it is)', async () => {
    const { c } = await caseOf('SELECT amount / qty AS r FROM orders', 'SQL-009');
    expect('error' in c.result!).toBe(false);
  });
  test('UNION collapses a legitimate duplicate; UNION ALL keeps it', async () => {
    const { r, c } = await caseOf('SELECT k FROM a UNION SELECT k FROM b', 'SQL-019');
    expect(c.changed).toBe(false); // the duplicate record vanished: that is the risk
    expect((rowsOf(r.base) as unknown[]).length).toBe(4);
  });
});

describe('safety', () => {
  test('only one SELECT is accepted; DuckDB refuses everything else', async () => {
    for (const q of ['DELETE FROM t', 'DROP TABLE t', "COPY t TO 'x.csv'", 'INSERT INTO t VALUES (1)', 'ATTACH \'x.db\'', 'SET enable_external_access = true', 'PRAGMA version']) {
      expect(await investigate(q, '', 1, TODAY, nodeDb)).toMatchObject({ error: expect.stringMatching(/Only SELECT|parse/) });
    }
    expect(await investigate('SELECT 1; SELECT 2', '', 1, TODAY, nodeDb)).toEqual({ error: 'Paste one SELECT statement at a time.' });
  });
  test('files, URLs and settings are out of reach', async () => {
    for (const q of ["SELECT * FROM read_csv('/etc/passwd')", "SELECT * FROM read_text('/etc/hosts')", "SELECT * FROM read_csv('https://example.com/x.csv')", "SELECT current_setting('enable_external_access') AS x"]) {
      const r = await inv(q);
      if (q.includes('current_setting')) expect(rowsOf(r.base)).toEqual([['false']]);
      else expect(rowsOf(r.base)).toMatch(/disabled by configuration|Permission|not exist|Catalog/i);
    }
  });
  test('a trailing comment or semicolon cannot break out of the wrapper', async () => {
    expect(rowsOf((await inv('SELECT 1 AS x; -- done')).base)).toEqual([['1']]);
    expect(rowsOf((await inv('SELECT 1 AS x -- done')).base)).toEqual([['1']]);
    expect(rowsOf((await inv("SELECT ';' AS x; /* a;b */ -- c;")).base)).toEqual([[';']]);
  });
  test('names that need quoting work in the sandbox', async () => {
    const r = await inv('SELECT "order id", "x""y" FROM "my schema"."Order Lines"');
    expect('error' in r.base).toBe(false);
  });
  test('three-part names and table functions are reported as not supported', async () => {
    expect((await inv('SELECT * FROM db.s.t')).unsupported.join()).toMatch(/three-part/);
    expect((await inv("SELECT * FROM range(3)")).unsupported.join()).toMatch(/table function/);
  });
});

describe('details', () => {
  test('DDL sets types; without it they are guessed and listed', async () => {
    const r = await inv('SELECT order_id, note FROM orders', 'CREATE TABLE orders (order_id BIGINT, note TEXT, placed_at TIMESTAMPTZ);');
    expect(r.guessed).toEqual([]);
    expect(r.data.get('orders')!.columns.map((c) => c.type)).toEqual(['BIGINT', 'VARCHAR', 'TIMESTAMPTZ']);
    expect((await inv('SELECT order_id, note FROM orders')).guessed).toEqual(['orders.order_id INTEGER', 'orders.note VARCHAR']);
    expect(readDdl('CREATE TABLE (').error).toMatch(/table definitions/);
  });
  test('the same seed gives the same data; another seed differs', async () => {
    const a = await investigate('SELECT amount FROM orders', '', 7, TODAY, nodeDb);
    const b = await investigate('SELECT amount FROM orders', '', 7, TODAY, nodeDb);
    const c = await investigate('SELECT amount FROM orders', '', 8, TODAY, nodeDb);
    expect(JSON.stringify((a as Done).base)).toBe(JSON.stringify((b as Done).base));
    expect(JSON.stringify((a as Done).base)).not.toBe(JSON.stringify((c as Done).base));
    expect(rng(1)()).toBe(rng(1)());
  });
  test('AND/OR: same level only; BETWEEN … AND and parentheses do not count', () => {
    expect(andOr("SELECT 1 FROM t WHERE a = 1 OR b = 2 AND c = 3")).toEqual([1]);
    expect(andOr("SELECT 1 FROM t WHERE (a = 1 OR b = 2) AND c BETWEEN 1 AND 2")).toEqual([]);
    expect(andOr("SELECT 1 FROM t WHERE a = 'x OR y' AND b = 1")).toEqual([]);
  });
  test('sameRows ignores order, not multiplicity', () => {
    expect(sameRows({ columns: ['a'], rows: [['1'], ['2']] }, { columns: ['a'], rows: [['2'], ['1']] })).toBe(true);
    expect(sameRows({ columns: ['a'], rows: [['1']] }, { columns: ['a'], rows: [['1'], ['1']] })).toBe(false);
  });
  test('the example finds the main traps and the report leaves the query out', async () => {
    const r = await inv(EXAMPLE_SQL, EXAMPLE_DDL);
    const ids = r.cases.map((c) => c.risk.rule);
    for (const id of ['SQL-001', 'SQL-006', 'SQL-012', 'SQL-013', 'SQL-024']) expect(ids).toContain(id);
    for (const md of [toMarkdown(r), toJson(r)]) {
      expect(md).not.toContain('SELECT customer_id FROM blocked_customers');
      expect(md).not.toContain("BETWEEN '2026-01-01'");
      expect(md).toContain('SQL-001');
    }
    expect(expectFindingsFile(toJson(r), 'sql-edge-cases').every((f) => f.status === 'suspected')).toBe(true);
  });
});

describe('assertions, reference query, edited tables, shrinking, export (Phase 19)', () => {
  const NOT_IN = 'SELECT customer_id FROM customers WHERE customer_id NOT IN (SELECT customer_id FROM orders)';
  const NOT_EXISTS = 'SELECT c.customer_id FROM customers c WHERE NOT EXISTS (SELECT 1 FROM orders o WHERE o.customer_id = c.customer_id)';
  const notIn = (r: Done) => r.cases.find((c) => c.risk.rule === 'SQL-001')!;
  const failing = (v: { failing?: unknown }) => (v.failing as { rows: unknown[] }).rows.length;

  test('a reference query makes the NOT IN edge case "incorrect"; the base data passes', async () => {
    const r = await inv(NOT_IN, '', { reference: NOT_EXISTS });
    expect(broken(r.baseVerdicts)).toBe(false);
    expect(broken(notIn(r).verdicts)).toBe(true);
    expect(notIn(r).verdicts![0].failing).toMatchObject({ rows: [['only in the reference', '3'], ['only in the reference', '4']] });
    expect(broken(r.cases.find((c) => c.risk.rule === 'SQL-014')!.verdicts)).toBe(false); // changed nothing that matters
  });

  test('without assertions nothing is called incorrect', async () => {
    const r = await inv(NOT_IN);
    expect(r.cases.every((c) => !broken(c.verdicts))).toBe(true);
  });

  test('shrinking keeps only the rows the failure needs: one customer and the NULL order', async () => {
    const r = await inv(NOT_IN, '', { reference: NOT_EXISTS });
    const s = await shrink(r, notIn(r), nodeDb);
    const rows = [...s.data.values()].map((t) => t.rows);
    expect(rows.flat()).toHaveLength(2); // one customer without orders, and the NULL order the edge case adds
    expect(rows[1]).toEqual([[null]]);
    expect(broken(s.verdicts)).toBe(true);
    expect(s.runs).toBeLessThan(40);
  });

  test('every assertion kind: holds on the base data, breaks when the data says so', async () => {
    const q = 'SELECT o.order_id, o.customer_id, o.amount FROM orders o LEFT JOIN customers c ON o.customer_id = c.customer_id';
    const A: Assertion[] = [
      { id: 1, kind: 'row_count', min: 1, max: 10 },
      { id: 2, kind: 'unique', columns: ['order_id'] },
      { id: 3, kind: 'not_null', column: 'amount' },
      { id: 4, kind: 'range', column: 'amount', min: '0' },
      { id: 5, kind: 'relationship', column: 'customer_id', table: 'customers', tableColumn: 'customer_id' },
      { id: 6, kind: 'aggregate', agg: 'sum', column: 'amount', table: 'orders', tableColumn: 'amount' },
      { id: 7, kind: 'custom', sql: 'SELECT * FROM result WHERE amount > 1000000' },
    ];
    const ddl = 'CREATE TABLE orders (order_id INTEGER, customer_id INTEGER, amount DECIMAL(12,2)); CREATE TABLE customers (customer_id INTEGER);';
    const ok = await inv(q, ddl, { assertions: A });
    expect(ok.checks.map((c) => c.error)).toEqual(A.map(() => undefined));
    expect(ok.baseVerdicts.map((v) => [v.id, failing(v)])).toEqual(A.map((a) => [a.id, 0]));
    // Break each one with edited tables.
    const d: Dataset = clone(ok.data);
    const o = d.get('orders')!.rows;
    o.push([...o[0]]); // duplicate order_id
    o[1][2] = null; // NULL amount
    o[2][2] = -5; // negative
    o[3][1] = 999; // no such customer
    const bad = await inv(q, ddl, { assertions: [...A.slice(0, 5), { id: 8, kind: 'row_count', max: 3 }, { id: 9, kind: 'aggregate', agg: 'count', column: 'order_id', value: '4' }], data: d });
    expect(Object.fromEntries(bad.baseVerdicts.map((v) => [v.id, failing(v)]))).toEqual({ 1: 0, 2: 1, 3: 1, 4: 1, 5: 1, 8: 1, 9: 1 });
  });

  test('an assertion is SQL the sandbox parses as one SELECT: anything else is not run', async () => {
    const r = await inv('SELECT 1 AS x', '', { assertions: [
      { id: 1, kind: 'custom', sql: 'DELETE FROM orders' },
      { id: 2, kind: 'custom', sql: 'SELECT 1; DROP TABLE x' },
      { id: 3, kind: 'custom', sql: "SELECT * FROM read_csv('/etc/passwd')" },
    ] });
    expect(r.checks[0].error).toMatch(/parse|Only SELECT/);
    expect(r.checks[1].error).toMatch(/Only SELECT|one SELECT/);
    expect((await inv('SELECT 1 AS x', '', { assertions: [{ id: 1, kind: 'relationship', column: 'x', table: 'nowhere', tableColumn: 'id' }] })).checks[0].error).toMatch(/table the query reads/);
    expect(r.baseVerdicts[0].error).toMatch(/disabled by configuration/);
    expect(broken(r.baseVerdicts)).toBe(false);
    expect(await investigate('SELECT 1', '', 1, TODAY, nodeDb, { reference: 'DROP TABLE t' })).toEqual({ error: expect.stringMatching(/^Reference query: .*Only SELECT/) });
  });

  test('shrinking keeps the edge case as the cause (emptying the tables would also give 0 rows)', async () => {
    const r = await inv(EXAMPLE_SQL, EXAMPLE_DDL, { assertions: [{ id: 1, kind: 'row_count', min: 1 }] });
    const s = await shrink(r, notIn(r), nodeDb);
    expect(s.data.get('blocked_customers')!.rows).toContainEqual([null]);
    expect(s.data.get('orders')!.rows.length).toBeGreaterThan(0);
    expect(broken(s.verdicts)).toBe(true);
  });

  test('order is compared only when asked', async () => {
    const q = 'SELECT order_id FROM orders ORDER BY order_id', ref = 'SELECT order_id FROM orders ORDER BY order_id DESC';
    expect(broken((await inv(q, '', { reference: ref })).baseVerdicts)).toBe(false);
    expect(broken((await inv(q, '', { reference: ref, ordered: true })).baseVerdicts)).toBe(true);
  });

  test('edited cells: NULL, numbers by column type, text kept', async () => {
    expect(parseCell('null', 'INTEGER')).toBe(null);
    expect(parseCell(' 12 ', 'INTEGER')).toBe(12);
    expect(parseCell('12', 'VARCHAR')).toBe('12');
    expect(parseCell('true', 'BOOLEAN')).toBe(true);
    expect(parseCell('2026-01-31', 'DATE')).toBe('2026-01-31');
    const r = await inv(NOT_IN);
    const d = clone(r.data);
    d.get('orders')!.rows.push([null]);
    expect(rowsOf((await inv(NOT_IN, '', { data: d })).base)).toEqual([]);
    // Edited tables whose columns no longer match the query are replaced by generated ones.
    d.set('orders', { ...d.get('orders')!, columns: [{ name: 'other', type: 'VARCHAR' }] });
    expect(rowsOf((await inv(NOT_IN, '', { data: d })).base)).toHaveLength(2);
    expect(problem({ id: 1, kind: 'range', column: 'nope', min: '1' }, ['x'], d)).toMatch(/not in the result/);
    expect(problem({ id: 1, kind: 'aggregate', agg: 'sum', column: 'x', value: 'abc' }, ['x'], d)).toMatch(/number/);
  });

  test('the exported script reproduces the failure in plain DuckDB', async () => {
    const q = 'SELECT customer_id FROM shop_customers WHERE customer_id NOT IN (SELECT customer_id FROM shop_orders)';
    const r = await inv(q, '', { reference: 'SELECT c.customer_id FROM shop_customers c WHERE NOT EXISTS (SELECT 1 FROM shop_orders o WHERE o.customer_id = c.customer_id)', assertions: [{ id: 1, kind: 'row_count', min: 1 }] });
    const script = toSqlScript(r, notIn(r).data!, 'SQL-001');
    expect(script).toContain('INSERT INTO "shop_orders"');
    const statements = script.split(/;\n/).map((x) => x.replace(/^(--[^\n]*\n|\n)+/, '').trim()).filter(Boolean);
    const results = [];
    for (const st of statements) results.push(await rawSql(st));
    await rawSql('DROP TABLE shop_customers; DROP TABLE shop_orders');
    expect(rowsOf(results[results.length - 3])).toEqual([]); // the query: 0 rows
    expect(rowsOf(results[results.length - 2])).toEqual([['0']]); // row count check breaks
    expect(rowsOf(results[results.length - 1]).length).toBe(2); // differs from the reference
  });
});

describe('your files as tables (workspace hand-over)', () => {
  test('names, types and the row cap', () => {
    expect(tableName('Orders 2026.csv')).toBe('orders_2026');
    expect(tableName('2026.json')).toBe('t_2026');
    const t = fileTable(loadText('id,amount,day,ts,ok,note\n1,2.5,2026-01-01,2026-01-01 10:00:00,true,a\n2,,2026-01-02,2026-01-02 11:00:00,false,\n', 'x.csv').table, 'x.csv');
    expect(t.columns.map((c) => c.type)).toEqual(['BIGINT', 'DOUBLE', 'DATE', 'TIMESTAMP', 'BOOLEAN', 'VARCHAR']);
    expect(t.rows[1]).toEqual([2, null, '2026-01-02', '2026-01-02 11:00:00', false, null]);
    const odd = loadText('qty,day,"my col"\n1,2026-01-01,1\n2,2026-02-30,2\ntwo,2026-01-03,3\n4,2026-01-04,4\n5,2026-01-05,5\n6,2026-01-06,x\n', 'odd.csv').table;
    const ot = fileTable(odd, 'odd.csv');
    expect(ot.columns.map((c) => c.type)).toEqual(['VARCHAR', 'VARCHAR', 'VARCHAR']); // 2026-02-30 is not a DATE
    expect(textColumnNotes(odd, ot)).toEqual([
      'qty is text, not BIGINT: 1 of 6 values doesn\'t fit, first "two". Use TRY_CAST(qty AS BIGINT): values that can\'t be cast become NULL.',
      'day is text, not DATE: 1 of 6 values doesn\'t fit, first "2026-02-30". Use TRY_CAST(day AS DATE): values that can\'t be cast become NULL.',
      'my col is text, not BIGINT: 1 of 6 values doesn\'t fit, first "x". Use TRY_CAST("my col" AS BIGINT): values that can\'t be cast become NULL.',
    ]);
    const big = fileTable(loadText('id\n' + Array.from({ length: MAX_FILE_ROWS + 5 }, (_, i) => i).join('\n'), 'big.csv').table, 'big.csv');
    expect(big.rows).toHaveLength(MAX_FILE_ROWS);
  });
  test('the query reads the real rows, and the edge cases are applied on top of them', async () => {
    const customers = fileTable(loadText('customer_id\n101\n102\n103\n', 'customers.csv').table, 'customers.csv');
    const orders = fileTable(loadText('customer_id\n101\n', 'orders.csv').table, 'orders.csv');
    const files: Dataset = new Map([[customers.key, customers], [orders.key, orders]]);
    const r = await inv('SELECT customer_id FROM customers WHERE customer_id NOT IN (SELECT customer_id FROM orders)', '', { files });
    expect(rowsOf(r.base)).toEqual([['102'], ['103']]);
    expect(rowsOf(r.cases.find((c) => c.risk.rule === 'SQL-001')!.result!)).toEqual([]);
  });
});
