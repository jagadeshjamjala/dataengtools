import { describe, expect, it } from 'vitest';
import { expectFindingsFile } from './helpers/findings';
import { parseDdl } from '../src/tools/schema-drift/logic/ddl';
import { diffSchemas, nameScore, type Change } from '../src/tools/schema-drift/logic/diff';
import { inferCsv, inferJson } from '../src/tools/schema-drift/logic/infer';
import { parseJsonSchema } from '../src/tools/schema-drift/logic/jsonschema';
import { typeText, walk, type Dialect } from '../src/tools/schema-drift/logic/model';
import { detectFormat } from '../src/tools/schema-drift/logic/read';
import { toJson, toMarkdown } from '../src/tools/schema-drift/logic/report';
import { backfillProblem, columnSql, migration, migrationText, validationQueries, type MigrationOptions } from '../src/tools/schema-drift/logic/sql';
import { sql as duck } from './helpers/duckdbNode';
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
    const o = { renames: { customer_id: 'rename' as const }, backfill: { status: "'new'" }, allowDestructive: true };
    const m = (dl: Dialect) => migrationText(migration(d, a, b, 'sales.orders', dl, o));
    expect(m('postgres')).toContain('ALTER TABLE sales.orders RENAME COLUMN customer_id TO cust_id;');
    expect(m('postgres')).toContain("ALTER TABLE sales.orders ALTER COLUMN created_at TYPE TIMESTAMPTZ USING created_at AT TIME ZONE 'UTC';");
    expect(m('snowflake')).toMatch(/status: Snowflake can't make this change in place/);
    expect(m('snowflake')).toContain('ALTER TABLE sales.orders ALTER COLUMN discount SET DATA TYPE NUMBER(7,2);');
    expect(m('bigquery')).toMatch(/BigQuery's DDL has no statement to make an existing column NOT NULL/);
    expect(m('databricks')).toMatch(/column mapping/);
    expect(migration(d, a, b, 'sales.orders', 'postgres', o).statements.filter((s) => s.destructive).map((s) => s.sql)).toEqual([
      expect.stringContaining('ALTER COLUMN status TYPE'), expect.stringContaining('ALTER COLUMN amount TYPE'), 'ALTER TABLE sales.orders DROP COLUMN note;',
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

// DET-001 / DET-002: one plan, nothing destructive or unfinished by default.
describe('Migration plan', () => {
  const plan = (a: string, b: string, d: Dialect = 'postgres', o: MigrationOptions = {}) => {
    const A = ddl(a, d), B = ddl(b, d);
    const m = migration(diffSchemas(A, B), A, B, 't', d, o);
    return { m, text: migrationText(m), runnable: migrationText(m).split('\n').filter((l) => !l.startsWith('--')).join('\n') };
  };
  const OLD = 'customer_id INT, full_name VARCHAR(100)', NEW = 'customer_id INT, name VARCHAR(100)';

  it('writes nothing for a possible rename until it is chosen, and never both alternatives', () => {
    const none = plan(OLD, NEW);
    expect(none.m.unresolved).toEqual(['full_name']);
    expect(none.runnable).toBe('');
    expect(none.text).toMatch(/full_name → name: possibly a rename \(not confirmed\)/);
    const ren = plan(OLD, NEW, 'postgres', { renames: { full_name: 'rename' } });
    expect(ren.runnable).toBe('ALTER TABLE t RENAME COLUMN full_name TO name;');
    const rep = plan(OLD, NEW, 'postgres', { renames: { full_name: 'replace' }, allowDestructive: true });
    expect(rep.runnable).toBe('ALTER TABLE t DROP COLUMN full_name; -- DESTRUCTIVE\nALTER TABLE t ADD COLUMN name VARCHAR(100);');
    expect(rep.text).not.toMatch(/RENAME/);
  });
  it('decides each candidate rename on its own', () => {
    const two = ['id INT, first_nm VARCHAR(50), last_nm VARCHAR(50)', 'id INT, first_name VARCHAR(50), last_name VARCHAR(50)'] as const;
    const p = plan(...two, 'postgres', { renames: { first_nm: 'rename' } });
    expect(p.m.unresolved).toEqual(['last_nm']);
    expect(p.runnable).toBe('ALTER TABLE t RENAME COLUMN first_nm TO first_name;');
  });
  it('comments out destructive statements until acknowledged', () => {
    const p = plan('id INT, note TEXT, code VARCHAR(50)', 'id INT, code VARCHAR(10)');
    expect(p.m.destructive).toBe(2);
    expect(p.runnable).not.toMatch(/^(ALTER|UPDATE)/m);
    expect(p.text).toContain('-- ALTER TABLE t DROP COLUMN note; -- DESTRUCTIVE: not included until you acknowledge it');
    expect(p.text).toMatch(/2 DESTRUCTIVE statements are commented out/);
    expect(plan('id INT, note TEXT, code VARCHAR(50)', 'id INT, code VARCHAR(10)', 'postgres', { allowDestructive: true }).runnable)
      .toContain('ALTER TABLE t DROP COLUMN note; -- DESTRUCTIVE');
  });
  it('puts preflight queries first and says what cannot be undone', () => {
    const p = plan('id INT, code VARCHAR(50)', 'id INT, code VARCHAR(10)', 'postgres', { allowDestructive: true });
    const lines = p.text.split('\n');
    expect(lines[0]).toMatch(/It has not been run on PostgreSQL/);
    expect(lines.findIndex((l) => l.includes('LENGTH(CAST(code'))).toBeLessThan(lines.findIndex((l) => l.startsWith('ALTER TABLE')));
    expect(p.text).toMatch(/can't be undone from this script: back the table up first/);
  });

  it('never enforces NOT NULL without a backfill, in any dialect', () => {
    for (const d of ['postgres', 'snowflake', 'databricks', 'bigquery'] as Dialect[]) {
      const p = plan('id INT, email VARCHAR(100)', 'id INT, email VARCHAR(100) NOT NULL, tier VARCHAR(10) NOT NULL', d);
      expect(p.runnable, d).not.toMatch(/NOT NULL/);
      expect(p.runnable, d).toMatch(/ADD COLUMN tier VARCHAR\(10\);/);
      if (d !== 'bigquery') expect(p.m.needsBackfill, d).toEqual(['email', 'tier']);
      else expect(p.text).toMatch(/BigQuery can't add a REQUIRED/);
    }
  });
  it('backfills with the expression given, then enforces (where the dialect can)', () => {
    const o = { backfill: { email: "'unknown@example.com'", tier: "'basic'" } };
    for (const d of ['postgres', 'snowflake', 'databricks'] as Dialect[]) {
      const p = plan('id INT, email VARCHAR(100)', 'id INT, email VARCHAR(100) NOT NULL, tier VARCHAR(10) NOT NULL', d, o);
      expect(p.runnable.split('\n'), d).toEqual([
        'SELECT COUNT(*) AS affected_rows', 'FROM t', 'WHERE email IS NULL;',
        "UPDATE t SET email = 'unknown@example.com' WHERE email IS NULL;", 'ALTER TABLE t ALTER COLUMN email SET NOT NULL;',
        'ALTER TABLE t ADD COLUMN tier VARCHAR(10);', "UPDATE t SET tier = 'basic' WHERE tier IS NULL;", 'ALTER TABLE t ALTER COLUMN tier SET NOT NULL;',
      ]);
    }
    const bq = plan('id INT64, email STRING', 'id INT64, email STRING NOT NULL', 'bigquery', { backfill: { email: "'x'" } });
    expect(bq.runnable).not.toMatch(/UPDATE|NOT NULL/);
    expect(bq.text).toMatch(/BigQuery's DDL has no statement/);
  });
  it('keeps a backfill to one expression', () => {
    expect(backfillProblem("'basic'; DROP TABLE t")).toMatch(/one expression/);
    expect(backfillProblem('x -- y')).toMatch(/one expression/);
    expect(backfillProblem("'it''s")).toBe('unbalanced quote');
    expect(backfillProblem("COALESCE(nick, 'n/a')")).toBeNull();
    const p = plan('id INT, email VARCHAR(100)', 'id INT, email VARCHAR(100) NOT NULL', 'postgres', { backfill: { email: "'a'; DROP TABLE t" } });
    expect(p.runnable).not.toMatch(/DROP TABLE|UPDATE/);
    expect(p.m.needsBackfill).toEqual(['email']);
  });

  it('quotes names the way the table was made, per dialect', () => {
    expect(columnSql('Order', true, 'postgres')).toBe('"Order"');
    expect(columnSql('a"b', true, 'snowflake')).toBe('"a""b"');
    expect(columnSql('a`b', true, 'databricks')).toBe('`a``b`');
    expect(columnSql('a`b', true, 'bigquery')).toBe('`a\\`b`');
    expect(columnSql('customer_id', false, 'snowflake')).toBe('customer_id'); // bare stays bare: Snowflake folds it to CUSTOMER_ID, as the table did
    expect(columnSql('order', false, 'postgres')).toBeNull(); // reserved and never quoted: depends on how the table was made
    expect(columnSql('we ird', false, 'postgres')).toBeNull();
    expect(plan('id INT, "Order" INT', 'id INT, "order_no" INT', 'postgres', { renames: { Order: 'rename' } }).runnable).toBe('ALTER TABLE t RENAME COLUMN "Order" TO "order_no";');
    expect(plan('id INT, "we ird" BIGINT', 'id INT, "we ird" INT', 'postgres', { allowDestructive: true }).runnable).toContain('ALTER TABLE t ALTER COLUMN "we ird" TYPE INT;');
    expect(plan('id INT, "user" INT', 'id INT, "User" INT').text).toMatch(/Name case changed: no single statement/);
    const fromData = inferCsv('id,order\n1,2\n');
    const m = migration(diffSchemas(fromData, ddl('id INT')), fromData, ddl('id INT'), 't', 'postgres', { allowDestructive: true });
    expect(migrationText(m)).toMatch(/order: the name needs quoting that depends on how the table was created/);
  });

  it('runs in DuckDB, in order, on a table with rows (syntax check for the PostgreSQL output; not a PostgreSQL run)', async () => {
    const A = 'id INTEGER, full_name VARCHAR(100), email VARCHAR(100), "Order" INTEGER, amount DECIMAL(12,2), note VARCHAR(20)';
    const B = 'id INTEGER, name VARCHAR(100), email VARCHAR(100) NOT NULL, "order_no" INTEGER, amount DECIMAL(10,2), tier VARCHAR(10) NOT NULL';
    const p = plan(A, B, 'postgres', { renames: { full_name: 'rename', Order: 'rename' }, backfill: { email: "'unknown'", tier: "'basic'" }, allowDestructive: true });
    expect(p.m.unresolved).toEqual([]);
    const t = `mig_${Date.now()}`;
    await duck(`CREATE TABLE ${t} (${A}); INSERT INTO ${t} VALUES (1, 'Asha', NULL, 7, 12.50, 'x'), (2, 'Ben', 'b@example.com', 8, 3.25, NULL);`);
    for (const st of p.runnable.replace(/--[^\n]*/g, '').split(';').map((x) => x.trim()).filter(Boolean)) await duck(st.replace(/\bt\b/, t) + ';');
    expect((await duck(`SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name = '${t}' ORDER BY ordinal_position`) as { rows: unknown }).rows).toEqual([
      ['id', 'INTEGER', 'YES'], ['name', 'VARCHAR', 'YES'], ['email', 'VARCHAR', 'NO'], ['order_no', 'INTEGER', 'YES'], ['amount', 'DECIMAL(10,2)', 'YES'], ['tier', 'VARCHAR', 'NO'],
    ]);
    expect((await duck(`SELECT name, email, tier FROM ${t} ORDER BY id`) as { rows: unknown }).rows).toEqual([['Asha', 'unknown', 'basic'], ['Ben', 'b@example.com', 'basic']]);
  });
});
