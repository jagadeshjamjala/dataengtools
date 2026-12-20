import { describe, expect, test } from 'vitest';
import { JsonError, parseRecords, toJsonText, type JValue } from '../src/tools/json-flattener/logic/json';
import { flagsOf, inferSchema, MAX_DEPTH, roleOf, sqlType, walk, type Node } from '../src/tools/json-flattener/logic/infer';
import { canExplode, crossProducts, defaultChoice, plan, preview, type Choice } from '../src/tools/json-flattener/logic/flatten';
import { toSql, type Dialect } from '../src/tools/json-flattener/logic/sql';
import { EXAMPLE, FIXTURES } from '../src/tools/json-flattener/fixtures';
import { sql } from './helpers/duckdbNode';

const load = (text: string) => {
  const { records } = parseRecords(text);
  return { records, root: inferSchema(records) };
};
const node = (root: Node, ...segs: (string | null)[]) => walk(root).find((n) => JSON.stringify(n.segs) === JSON.stringify(segs))!;
const explodeAll = (root: Node, outer = true): Choice => ({ ...defaultChoice(root), exploded: new Set(walk(root).filter(canExplode).map((n) => n.id)), outer });
const opts = (dialect: Dialect, parsed = false) => ({ dialect, table: 'orders_raw', column: 'payload', parsed, target: 'orders_flat' });

describe('parsing', () => {
  test('every fixture parses, in the right format', () => {
    for (const text of Object.values(FIXTURES)) expect(() => parseRecords(text)).not.toThrow();
    expect(parseRecords(FIXTURES['simple object']).format).toBe('object');
    expect(parseRecords(FIXTURES['array of objects'])).toMatchObject({ format: 'array', total: 3 });
    expect(parseRecords(FIXTURES.ndjson)).toMatchObject({ format: 'lines', total: 3 });
    expect(parseRecords(FIXTURES['array of scalars']).total).toBe(5);
  });

  test('a big integer keeps every digit', () => {
    const { records } = parseRecords(FIXTURES['big integer']);
    expect(toJsonText(records[0])).toBe('{"id":9007199254740993,"n":1}');
  });

  test('malformed JSON gives the line and column, never a crash', () => {
    const cases: [string, number, number][] = [
      ['{"a": 1,\n  "b": }', 2, 8],
      ['[{"a": 1}, {"a": 2]', 1, 19],
      ['{"a": 1}\n{"a": 2\n{"a": 3}', 3, 1],
      ['{"a": "line\nbreak"}', 1, 12],
      ['{"a": tru}', 1, 7],
      ['', 1, 1],
      ['[1, 2', 1, 6],
    ];
    for (const [text, line, column] of cases) {
      let err: unknown;
      try { parseRecords(text); } catch (e) { err = e; }
      expect(err, text).toBeInstanceOf(JsonError);
      expect([(err as JsonError).line, (err as JsonError).column], text).toEqual([line, column]);
    }
  });

  test('deep hostile nesting is an error, not a stack overflow', () => {
    expect(() => parseRecords('['.repeat(100_000))).toThrow(JsonError);
  });

  test('keeps only the records asked for, but counts them all', () => {
    const text = Array.from({ length: 2500 }, (_, i) => `{"id": ${i}}`).join('\n');
    expect(parseRecords(text, 1000)).toMatchObject({ total: 2500, truncated: false });
    expect(parseRecords(text, 1000).records).toHaveLength(1000);
  });

  test('a sample cut mid-record ends at the last whole record', () => {
    const cut = '[{"id": 1}, {"id": 2}, {"id": 3, "na';
    expect(parseRecords(cut, 1000, true)).toMatchObject({ total: 2, truncated: true });
    expect(() => parseRecords(cut)).toThrow(JsonError);
  });
});

describe('schema', () => {
  test('presence, nulls, examples and array lengths', () => {
    const { root } = load(EXAMPLE);
    const coupon = node(root, 'coupon');
    expect([coupon.seen, coupon.of]).toEqual([1, 4]);
    expect(node(root, 'first name').nulls).toBe(1);
    expect(node(root, 'items').arr).toEqual({ min: 0, max: 3, sum: 6, count: 4 });
    expect(node(root, 'customer', 'name').examples).toEqual(['Ada Brook', 'Ben Ortiz', 'Chen Wu']);
  });

  test('flags: mixed types (kept as text), sparse, big integer, awkward keys', () => {
    expect(flagsOf(node(load(FIXTURES['mixed types']).root, 'zip'))).toContain('mixed');
    expect(sqlType(node(load(FIXTURES['mixed types']).root, 'zip'))).toBe('string');
    expect(flagsOf(node(load(FIXTURES['sparse field']).root, 'promo'))).toContain('sparse');
    expect(flagsOf(node(load(FIXTURES['sparse field']).root, 'id'))).not.toContain('sparse');
    const big = node(load(FIXTURES['big integer']).root, 'id');
    expect(flagsOf(big)).toContain('bigint');
    expect(sqlType(big)).toBe('string');
    expect(sqlType(node(load(FIXTURES['big integer']).root, 'n'))).toBe('bigint');
    const keys = load(FIXTURES['key with space, dot and quote']).root;
    for (const k of ['first name', 'a.b', 'say "hi"', '2nd', "it's"]) expect(flagsOf(node(keys, k)), k).toContain('key');
    expect(flagsOf(node(load(FIXTURES['simple object']).root, 'name'))).toEqual([]);
  });

  test(`nesting deeper than ${MAX_DEPTH} levels stops and stays JSON text`, () => {
    const deep = '{"a":'.repeat(15) + '1' + '}'.repeat(15);
    const { root } = load(deep);
    const capped = walk(root).filter((n) => n.capped);
    expect(capped).toHaveLength(1);
    expect(capped[0].segs).toHaveLength(MAX_DEPTH);
    expect(roleOf(capped[0])).toBe('json');
  });
});

describe('flattening', () => {
  test('empty and missing arrays: kept (outer) or dropped', () => {
    const { records, root } = load(FIXTURES['empty and missing arrays']);
    const outer = preview(plan(root, explodeAll(root, true)), records);
    expect(outer.rows).toEqual([['1', 'A'], ['2', null], ['3', null], ['4', null]]);
    expect(preview(plan(root, explodeAll(root, false)), records).rows).toEqual([['1', 'A']]);
  });

  test('an array not exploded stays one column of JSON text', () => {
    const { records, root } = load(FIXTURES.ndjson);
    expect(preview(plan(root, defaultChoice(root)), records).rows).toEqual([['1', '["a","b"]'], ['2', '[]'], ['3', null]]);
  });

  test('the estimate: rows per record', () => {
    const { records, root } = load(EXAMPLE);
    const items = node(root, 'items');
    const p = preview(plan(root, { ...defaultChoice(root), exploded: new Set([items.id]) }), records);
    expect(p.total).toBe(1 + 2 + 1 + 3); // 2 + 1 + (empty, kept) + 3
    expect(p.perRecord).toBe(7 / 4);
  });

  test('two sibling arrays: cross-product warning with the multiplied count', () => {
    const { records, root } = load(EXAMPLE);
    const p = plan(root, { ...defaultChoice(root), exploded: new Set([node(root, 'items').id, node(root, 'payments').id]) });
    const [c] = crossProducts(p, records);
    expect(c.arrays.map((e) => e.node.segs[0])).toEqual(['items', 'payments']);
    expect(c.rows).toBe(2 * 2 + 1 * 2 + 1 + 3 * 1); // the empty pair keeps one row (outer)
    expect(c.rows).toBe(preview(p, records).total);
    expect(c.example).toEqual({ lengths: [2, 2], rows: 4 });
    // One array, or nested arrays, is not a cross product.
    expect(crossProducts(plan(root, { ...defaultChoice(root), exploded: new Set([node(root, 'items').id]) }), records)).toEqual([]);
    const nested = load(FIXTURES['nested array inside array']);
    expect(crossProducts(plan(nested.root, explodeAll(nested.root)), nested.records)).toEqual([]);
  });

  test('column names: snake_case from the path, unique, never a bare reserved word', () => {
    const { root } = load('{"customer": {"address": {"zip": 1}}, "customer_address_zip": 2, "order": 3, "2nd": 4, "firstName": 5}');
    expect(plan(root, defaultChoice(root)).columns.map((c) => c.name)).toEqual(['customer_address_zip', 'customer_address_zip_2', 'order_', 'c_2nd', 'first_name']);
  });
});

// Every fixture, every way: no arrays exploded, all exploded (outer and not), stored as text and as DuckDB JSON.
describe('the generated DuckDB SQL returns the preview rows', () => {
  const norm = (rows: (string | null)[][], types: string[]) =>
    rows.map((r) => JSON.stringify(r.map((v, i) => (v !== null && types[i] === 'double' ? Number(v) : v)))).sort();

  for (const [name, text] of Object.entries({ ...FIXTURES, example: EXAMPLE })) {
    test(name, async () => {
      const { records, root } = load(text);
      const values = records.map((r: JValue) => `(${`'${toJsonText(r).replace(/'/g, "''")}'`})`).join(', ');
      await sql(`CREATE OR REPLACE TABLE raw_text AS SELECT * FROM (VALUES ${values}) v(payload)`);
      for (const choice of [defaultChoice(root), explodeAll(root, true), explodeAll(root, false)]) {
        const p = plan(root, choice);
        const want = norm(preview(p, records, Infinity).rows, p.columns.map((c) => c.type));
        for (const parsed of [false, true]) {
          await sql(`CREATE OR REPLACE TABLE orders_raw AS SELECT ${parsed ? 'payload::JSON' : 'payload'} AS payload FROM raw_text`);
          const out = toSql(p, opts('duckdb', parsed));
          if ('error' in out) throw new Error(out.error);
          const got = await sql(out.select.replace(/;$/, ''));
          if ('error' in got) throw new Error(`${got.error}\n${out.select}`);
          expect(norm(got.rows, p.columns.map((c) => c.type)), `${out.select}\nparsed: ${parsed}`).toEqual(want);
        }
      }
    }, 30_000);
  }
});

describe('SQL for the other dialects', () => {
  const { root } = load(EXAMPLE);
  const choice = { ...defaultChoice(root), exploded: new Set([node(root, 'items').id]) };
  for (const d of ['snowflake', 'bigquery', 'databricks'] as Dialect[]) {
    for (const parsed of [false, true]) {
      test(`${d}, ${parsed ? 'parsed' : 'text'} column`, () => {
        const out = toSql(plan(root, choice), opts(d, parsed));
        if ('error' in out) throw new Error(out.error);
        expect(out.select).toMatchSnapshot();
        expect(out.ctas).toContain('CREATE TABLE orders_flat AS\nSELECT');
      });
    }
    test(`${d}: awkward keys and nested arrays`, () => {
      const keys = load(FIXTURES['key with space, dot and quote']).root;
      const nested = load(FIXTURES['nested array inside array']).root;
      const a = toSql(plan(keys, defaultChoice(keys)), opts(d, true));
      const b = toSql(plan(nested, explodeAll(nested, false)), opts(d, true));
      expect('select' in a && a.select).toMatchSnapshot();
      expect('select' in b && b.select).toMatchSnapshot();
    });
  }

  test('BigQuery notes a key with a double quote or backslash (escape not in its docs), and only then', () => {
    const keys = load(FIXTURES['key with space, dot and quote']).root;
    const odd = (n: string[]) => n.some((x) => x.includes("double quote or backslash"));
    const a = toSql(plan(keys, defaultChoice(keys)), opts('bigquery'));
    const b = toSql(plan(root, defaultChoice(root)), opts('bigquery'));
    expect('notes' in a && odd(a.notes)).toBe(true);
    expect('notes' in b && odd(b.notes)).toBe(false);
  });

  test('names are checked; quoted names use the dialect\'s quotes', () => {
    const p = plan(root, defaultChoice(root));
    expect(toSql(p, { ...opts('duckdb'), table: 'orders; DROP TABLE x' })).toHaveProperty('error');
    expect(toSql(p, { ...opts('duckdb'), column: 'pay"load' })).toHaveProperty('error');
    expect(toSql(p, { ...opts('duckdb'), target: '-x' })).toHaveProperty('error');
    const bq = toSql(p, { ...opts('bigquery'), table: 'shop."raw orders"'.replace(' ', '_') });
    expect('select' in bq && bq.select).toContain('FROM shop.`raw_orders` t');
  });
});
