import { describe, expect, it } from 'vitest';
import { expectFindingsFile } from './helpers/findings';
import { parseDdl } from '../src/tools/schema-drift/logic/ddl';
import { diffSchemas, nameScore, type Change } from '../src/tools/schema-drift/logic/diff';
import { inferCsv, inferJson } from '../src/tools/schema-drift/logic/infer';
import { parseJsonSchema } from '../src/tools/schema-drift/logic/jsonschema';
import { typeText, walk, type Dialect } from '../src/tools/schema-drift/logic/model';
import { detectFormat } from '../src/tools/schema-drift/logic/read';
import { toJson, toMarkdown } from '../src/tools/schema-drift/logic/report';
import { migration, validationQueries } from '../src/tools/schema-drift/logic/sql';
import { BASELINE, INCOMING, USAGE } from '../src/tools/schema-drift/fixtures/example';

const ddl = (cols: string, d: Dialect = 'postgres') => parseDdl(`CREATE TABLE t (${cols});`, d);
const diff = (a: string, b: string, d: Dialect = 'postgres', mapping: 'name' | 'position' = 'name') => diffSchemas(ddl(a, d), ddl(b, d), { mapping });
const one = (a: string, b: string, d?: Dialect): Change => {
  const ch = diff(a, b, d).changes;
  expect(ch).toHaveLength(1);
  return ch[0];
};

describe('DDL reading', () => {
  it('reads types, keys, defaults and dialect meanings', () => {
    const s = parseDdl(`CREATE TABLE IF NOT EXISTS sales.orders (
      id BIGINT, code CHARACTER VARYING(12) NOT NULL DEFAULT 'x', amt DECIMAL(10,2), f FLOAT, d DOUBLE PRECISION,
      ts TIMESTAMP, tz TIMESTAMP WITH TIME ZONE, ok BOOLEAN, PRIMARY KEY (id)
    ) PARTITION BY RANGE (ts);`, 'postgres');
    expect(s.name).toBe('sales.orders');
    expect(s.fields.map(typeText)).toEqual(['integer (64-bit)', 'string(12)', 'decimal(10,2)', 'float (64-bit)', 'float (64-bit)', 'timestamp without time zone', 'timestamp with time zone', 'boolean']);
    expect(s.fields[0]).toMatchObject({ nullable: false, constraints: ['primary key'] });
    expect(s.fields[1]).toMatchObject({ nullable: false, defaultValue: "'x'" });
    expect(s.fields[5].constraints).toEqual(['partition key']);
  });
  it('keeps each dialect\'s meaning of a type name', () => {
    expect(typeText(ddl('a INT', 'snowflake').fields[0])).toBe('decimal(38,0)');
    expect(typeText(ddl('a INT', 'bigquery').fields[0])).toBe('integer (64-bit)');
    expect(typeText(ddl('a INT', 'databricks').fields[0])).toBe('integer (32-bit)');
    expect(typeText(ddl('a TIMESTAMP', 'snowflake').fields[0])).toBe('timestamp without time zone');
    expect(typeText(ddl('a TIMESTAMP', 'bigquery').fields[0])).toBe('timestamp with time zone');
    expect(typeText(ddl('a TIMESTAMP', 'databricks').fields[0])).toBe('timestamp with time zone');
    expect(typeText(ddl('a DECIMAL', 'databricks').fields[0])).toBe('decimal(10,0)');
    expect(typeText(ddl('a FLOAT', 'databricks').fields[0])).toBe('float (32-bit)');
  });
  it('reads nested STRUCT and ARRAY types', () => {
    const s = ddl('id INT64, address STRUCT<city STRING, zip STRING NOT NULL>, tags ARRAY<STRING>, items ARRAY<STRUCT<sku STRING, qty INT64>>', 'bigquery');
    expect(walk(s.fields).map((f) => `${f.path}:${f.family}`)).toEqual([
      'id:integer', 'address:struct', 'address.city:string', 'address.zip:string', 'tags:array', 'tags[]:string', 'items:array', 'items[]:struct', 'items[].sku:string', 'items[].qty:integer',
    ]);
    expect(s.fields[1].children![1].nullable).toBe(false);
    expect(walk(ddl('m MAP<STRING, INT>, s STRUCT<a: INT>', 'databricks').fields).map((f) => f.path)).toEqual(['m', 'm.key', 'm.value', 's', 's.a']);
  });
  it('ignores comments and refuses what it cannot read', () => {
    expect(ddl('a INT, -- b INT,\n c INT').fields.map((f) => f.name)).toEqual(['a', 'c']);
    expect(() => parseDdl('SELECT 1', 'postgres')).toThrow(/no CREATE TABLE/);
    expect(() => parseDdl('CREATE TABLE t AS SELECT 1', 'postgres')).toThrow(/AS SELECT/);
    expect(parseDdl('CREATE TABLE a (x INT); CREATE TABLE b (y INT);', 'postgres').notes[0]).toMatch(/1 more CREATE TABLE/);
  });
});

describe('JSON Schema and data', () => {
  it('reads JSON Schema with required, nullable, formats, nesting and $ref', () => {
    const s = parseJsonSchema(JSON.stringify({
      title: 'order', type: 'object', required: ['id', 'placed'],
      properties: {
        id: { type: 'integer', format: 'int64' }, placed: { type: 'string', format: 'date-time' },
        note: { type: ['string', 'null'], maxLength: 200 }, status: { enum: ['new', 'paid'], type: 'string' },
        customer: { $ref: '#/$defs/customer' }, lines: { type: 'array', items: { type: 'object', properties: { sku: { type: 'string' } } } },
      },
      $defs: { customer: { type: 'object', properties: { email: { type: 'string' } } } },
    }));
    expect(walk(s.fields).map((f) => `${f.path}:${typeText(f)}:${f.nullable}`)).toEqual([
      'id:integer (64-bit):false', 'placed:timestamp with time zone:false', 'note:string(200):true', 'status:string:true',
      'customer:struct:true', 'customer.email:string:true', 'lines:array of struct:true', 'lines[]:struct:false', 'lines[].sku:string:true',
    ]);
    expect(s.fields[3].enumValues).toEqual(['new', 'paid']);
    expect(() => parseJsonSchema('{"type":"string"}')).toThrow(/properties/);
  });
  it('infers families from data, never claiming NOT NULL', () => {
    const s = inferCsv('id,amount,day,flag,note\n1,10.50,2026-01-01,true,\n2,3,2026-01-02,false,hi\n');
    expect(s.fields.map((f) => `${f.name}:${f.family}:${f.nullable}`)).toEqual(['id:integer:unknown', 'amount:decimal:unknown', 'day:date:unknown', 'flag:boolean:unknown', 'note:string:true']);
    expect(s.data!.rows).toBe(2);
    const j = inferJson('{"id": 1, "customer": {"email": "a@example.com"}}\n{"id": 2, "customer": {"email": null}}');
    expect(j.fields.map((f) => `${f.path}:${f.family}:${f.nullable}`)).toEqual(['id:integer:unknown', 'customer.email:string:true']);
  });
  it('detects the format', () => {
    expect(detectFormat('create or replace transient table x (a int)')).toBe('ddl');
    expect(detectFormat('{"$schema": "x", "properties": {}}')).toBe('json-schema');
    expect(detectFormat('[{"a":1}]')).toBe('json-data');
    expect(detectFormat('a,b\n1,2')).toBe('csv-data');
    expect(detectFormat('{}', 'x.ndjson')).toBe('json-data');
  });
});

describe('Changes and their risk', () => {
  const cases: [string, string, string, string, Change['oldReadsNew'], Change['newReadsOld']][] = [
    ['a INT', 'a INT, b INT', 'Added', 'low', 'ok', 'ok'],
    ['a INT', 'a INT, b INT NOT NULL', 'Added, required, no default', 'high', 'ok', 'breaks'],
    ['a INT, b INT', 'a INT', 'Removed', 'high', 'breaks', 'ok'],
    ['a INT', 'a BIGINT', 'Integer widened', 'low', 'check', 'ok'],
    ['a BIGINT', 'a INT', 'Integer narrowed', 'high', 'ok', 'check'],
    ['a VARCHAR(10)', 'a VARCHAR(20)', 'Text length increased', 'low', 'check', 'ok'],
    ['a VARCHAR(20)', 'a VARCHAR(10)', 'Text length reduced', 'high', 'ok', 'check'],
    ['a NUMERIC(10,2)', 'a NUMERIC(12,2)', 'Decimal precision increased', 'depends', 'check', 'ok'],
    ['a NUMERIC(10,2)', 'a NUMERIC(11,1)', 'Decimal scale reduced', 'high', 'ok', 'check'],
    ['a NUMERIC(10,2)', 'a NUMERIC(8,2)', 'Decimal precision reduced', 'high', 'ok', 'check'],
    ['a INT', 'a INT NOT NULL', 'Nullable → NOT NULL', 'high', 'ok', 'check'],
    ['a INT NOT NULL', 'a INT', 'NOT NULL → nullable', 'medium', 'check', 'ok'],
    ['a INT DEFAULT 0', 'a INT DEFAULT 1', 'Default changed', 'medium', 'ok', 'ok'],
    ['a TIMESTAMP', 'a TIMESTAMPTZ', 'Time zone added to timestamp', 'high', 'check', 'check'],
    ['a TEXT', 'a INT', 'Type changed', 'high', 'ok', 'check'],
    ['a INT', 'a TEXT', 'Type changed', 'medium', 'breaks', 'ok'],
    ['a TIMESTAMP', 'a DATE', 'Type changed', 'high', 'ok', 'check'],
    ['a NUMERIC(10,2)', 'a INT', 'Type changed', 'high', 'ok', 'check'],
    ['a INT', 'a NUMERIC(12,2)', 'Type changed', 'low', 'check', 'ok'],
    ['a INT', 'a NUMERIC(5,0)', 'Type changed', 'high', 'check', 'check'],
    ['a Int', 'A INT', 'Name case changed', 'depends', 'check', 'check'],
    ['a INT', 'a FANCYTYPE', 'Type not recognized', 'depends', 'check', 'check'],
  ];
  for (const [a, b, what, risk, oldNew, newOld] of cases) {
    it(`${a} → ${b}: ${what}`, () => expect(one(a, b)).toMatchObject({ what, risk, oldReadsNew: oldNew, newReadsOld: newOld }));
  }
  it('nothing changed', () => expect(diff('a INT, b TEXT', 'a INT, b TEXT').changes).toEqual([]));
  it('Snowflake INT → BIGINT is no change (both NUMBER(38,0))', () => expect(diff('a INT', 'a BIGINT', 'snowflake').changes).toEqual([]));
  it('both limits of a decimal shrinking are reported', () => expect(diff('a NUMERIC(12,2)', 'a NUMERIC(10,1)').changes.map((c) => c.what)).toEqual(['Decimal scale reduced', 'Decimal precision reduced']));
  it('reorder depends on how readers map columns', () => {
    expect(diff('a INT, b INT', 'b INT, a INT').changes[0]).toMatchObject({ what: 'Columns reordered', risk: 'depends', oldReadsNew: 'ok' });
    expect(diff('a INT, b INT', 'b INT, a INT', 'postgres', 'position').changes[0]).toMatchObject({ risk: 'high', oldReadsNew: 'breaks' });
    expect(diff('a INT, b INT', 'a INT, x INT, b INT', 'postgres', 'position').changes[0]).toMatchObject({ what: 'Added', oldReadsNew: 'breaks' });
  });
  it('table keys: primary, partition, cluster', () => {
    const d = diffSchemas(parseDdl('CREATE TABLE t (a INT PRIMARY KEY, b INT) PARTITION BY (a)', 'postgres'), parseDdl('CREATE TABLE t (a INT, b INT, PRIMARY KEY (a, b)) PARTITION BY (b) CLUSTER BY (a)', 'postgres'));
    expect(d.changes.filter((c) => c.path === '(table)').map((c) => [c.what, c.before, c.after])).toEqual([
      ['Primary key changed', 'a', 'a, b'], ['Partition key changed', 'a', 'b'], ['Cluster key changed', '(none)', 'a'],
    ]);
  });
  it('nested fields are compared recursively; a list becoming a value breaks both ways', () => {
    const d = diff('id INT64, address STRUCT<city STRING, zip STRING>, tags ARRAY<STRING>', 'id INT64, address STRUCT<city STRING, zip INT64>, tags STRING', 'bigquery');
    expect(d.changes.map((c) => [c.path, c.what, c.risk])).toEqual(expect.arrayContaining([['address.zip', 'Type changed', 'high'], ['tags', 'Type changed', 'high'], ['tags[]', 'Removed', 'high']]));
    expect(d.changes.find((c) => c.path === 'tags')).toMatchObject({ oldReadsNew: 'breaks', newReadsOld: 'breaks' });
  });
});

describe('Probable renames', () => {
  it('pairs similar names but still reports remove and add', () => {
    const d = diff('id INT, customer_id INT', 'id INT, cust_id INT');
    expect(d.changes.map((c) => c.what).sort()).toEqual(['Added (possible rename)', 'Removed (possible rename)']);
    expect(d.changes[0].rename).toMatchObject({ from: 'customer_id', to: 'cust_id' });
    expect(d.changes[0].why).toMatch(/not confirmed/);
  });
  it('does not pair unrelated columns', () => expect(diff('id INT, price NUMERIC(10,2)', 'id INT, region TEXT').changes.every((c) => !c.rename)).toBe(true));
  it('uses shared sample values when both sides are data', () => {
    const d = diffSchemas(inferCsv('id,zz\n1,a\n2,b\n3,c\n'), inferCsv('id,qq\n1,a\n2,b\n3,c\n'));
    expect(d.changes.find((c) => c.rename)!.rename!.reasons).toContain('100% of sample values shared');
  });
  it('scores names', () => {
    expect(nameScore('customer_id', 'cust_id')).toBeGreaterThanOrEqual(0.5);
    expect(nameScore('orderDate', 'order_date')).toBe(1);
    expect(nameScore('price', 'region')).toBeLessThan(0.5);
  });
});

describe('Data against a declared schema', () => {
  it('counts confirmed losses, with row numbers', () => {
    const declared = ddl('id INT NOT NULL, amount NUMERIC(5,2), code VARCHAR(3), day DATE');
    const data = inferCsv('id,amount,code,day\n1,10.5,abc,2026-01-01\n3000000000,1234.5,abcd,2026-13-45\n,1.234,ab,2026-02-01\n');
    const d = diffSchemas(declared, data);
    expect(d.dataSide).toBe('incoming');
    const got = Object.fromEntries(d.dataChecks.filter((x) => x.count > 0).map((x) => [`${x.path}: ${x.what}`, x.rows]));
    expect(got).toEqual({
      'id: outside the 32-bit range': [2],
      'id: empty, but the column is NOT NULL': [3],
      'amount: more than 3 digits before the point': [2],
      'amount: more than 2 decimal places (rounded)': [3],
      'code: longer than 3 characters': [2],
      'day: not a date': [2],
    });
    expect(d.changes.filter((c) => c.what === 'Type changed')).toEqual([]); // families are checked through the values instead
  });
  it('reports columns missing from the data', () => {
    const d = diffSchemas(ddl('id INT, email TEXT'), inferCsv('id\n1\n'));
    expect(d.changes.map((c) => [c.path, c.what])).toEqual([['email', 'Removed']]);
  });
});

describe('Example, SQL and exports', () => {
  const a = parseDdl(BASELINE, 'postgres');
  const b = parseDdl(INCOMING, 'postgres');
  const d = diffSchemas(a, b, { mapping: 'name', sql: USAGE });
  it('finds what the example was built with', () => {
    expect(d.changes.map((c) => `${c.path} ${c.what}`).sort()).toEqual([
      'amount Decimal precision reduced', 'amount Decimal scale reduced', 'channel Added', 'created_at Time zone added to timestamp',
      'cust_id Added (possible rename)', 'customer_id Removed (possible rename)', 'discount Decimal precision increased',
      'note Removed', 'order_date Type changed', 'status Nullable → NOT NULL', 'status Text length reduced',
    ]);
    expect(d.changes.find((c) => c.path === 'customer_id')!.usedIn).toEqual([1, 4]);
  });
  it('writes validation queries only for safe names', () => {
    const v = validationQueries(d, 'sales.orders', 'postgres');
    expect(v.queries.map((q) => q.sql.split('\n').pop())).toEqual([
      'WHERE LENGTH(CAST(status AS TEXT)) > 10;', 'WHERE status IS NULL;', 'WHERE amount <> ROUND(amount, 1);', 'WHERE ABS(amount) >= 1000000000;',
    ]);
    expect(validationQueries(d, 'orders; DROP TABLE x', 'postgres').error).toMatch(/table name/);
    const odd = diffSchemas(parseDdl('CREATE TABLE t ("we ird" BIGINT)', 'postgres'), parseDdl('CREATE TABLE t ("we ird" INT)', 'postgres'));
    expect(validationQueries(odd, 't', 'postgres')).toMatchObject({ queries: [], skipped: [{ why: /quoting/ }] });
    const cast = validationQueries(diff('a TEXT', 'a INT'), 't', 'bigquery').queries[0].sql;
    expect(cast).toContain('SAFE_CAST(a AS INT64) IS NULL');
  });
  it('writes migrations within each dialect\'s documented limits', () => {
    const m = (dl: Dialect) => migration(d, a, b, 'sales.orders', dl).statements.map((s) => s.sql).join('\n');
    expect(m('postgres')).toContain('ALTER TABLE sales.orders RENAME COLUMN customer_id TO cust_id;');
    expect(m('postgres')).toContain("ALTER TABLE sales.orders ALTER COLUMN created_at TYPE TIMESTAMPTZ USING created_at AT TIME ZONE 'UTC';");
    expect(m('snowflake')).toMatch(/status: Snowflake can't make this change in place/);
    expect(m('snowflake')).toContain('ALTER TABLE sales.orders ALTER COLUMN discount SET DATA TYPE NUMBER(7,2);');
    expect(m('bigquery')).toMatch(/BigQuery's DDL has no statement to make an existing column NOT NULL/);
    expect(m('bigquery')).toMatch(/BigQuery can't add a REQUIRED/);
    expect(m('databricks')).toMatch(/column mapping/);
    expect(migration(d, a, b, 'sales.orders', 'postgres').statements.filter((s) => s.destructive).map((s) => s.sql)).toEqual([
      expect.stringContaining('ALTER COLUMN status TYPE'), expect.stringContaining('ALTER COLUMN amount TYPE'),
      'ALTER TABLE sales.orders DROP COLUMN customer_id;', 'ALTER TABLE sales.orders DROP COLUMN note;',
    ]);
  });
  it('exports hold no data values', () => {
    const data = inferCsv('id,secret\n1,hunter2\n');
    const dd = diffSchemas(ddl('id INT, secret VARCHAR(3)'), data);
    for (const out of [toMarkdown(dd, ddl('id INT'), data), toJson(dd, ddl('id INT'), data)]) expect(out).not.toContain('hunter2');
    expect(expectFindingsFile(toJson(dd, ddl('id INT'), data), 'schema-drift').some((f) => f.ruleId === 'data-check' && f.status === 'confirmed')).toBe(true);
    expect(toMarkdown(d, a, b)).toContain('| amount | Decimal scale reduced | high | decimal(12,2) | decimal(10,1) | works | check |');
  });
  it('stays fast on hostile DDL', () => {
    const t = performance.now();
    parseDdl(`CREATE TABLE t (${Array.from({ length: 2000 }, (_, i) => `c${i} STRUCT<${'a STRUCT<'.repeat(20)}x INT${'>'.repeat(20)}>`).join(', ')})`, 'bigquery');
    expect(() => parseDdl(`CREATE TABLE t (a ${'<'.repeat(50000)}`, 'postgres')).toThrow();
    parseDdl(`CREATE TABLE t (a ARRAY${'<'.repeat(50000)})`, 'postgres');
    expect(performance.now() - t).toBeLessThan(3000);
  });
});
