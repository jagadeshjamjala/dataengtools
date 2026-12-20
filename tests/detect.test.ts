import { describe, expect, it } from 'vitest';
import { detect } from '../src/lib/detect';
import { tools } from '../src/registry';

const ids = (r: ReturnType<typeof detect>) => r.map((s) => s.toolId);

describe('detect', () => {
  it('two CSV/Parquet files -> mismatch', () => {
    expect(ids(detect({ files: [{ name: 'a.csv' }, { name: 'b.PARQUET' }] }))).toEqual(['mismatch']);
    expect(ids(detect({ files: [{ name: 'a.csv' }] }))).toEqual(['csv-autopsy']);
    expect(ids(detect({ files: [{ name: 'a.parquet' }] }))).toEqual(['parquet-inspector']);
    expect(ids(detect({ files: [{ name: 'a.parquet' }, { name: 'b.parquet' }] }))).toEqual(['mismatch', 'parquet-inspector']);
    expect(ids(detect({ files: [{ name: 'a.parquet' }, { name: 'b.parquet' }, { name: 'c.parquet' }] }))).toEqual(['parquet-inspector']);
    expect(ids(detect({ text: 'CREATE TABLE a (x INT);\nCREATE TABLE a (x BIGINT);' }))).toContain('schema-drift');
    expect(ids(detect({ text: 'CREATE TABLE a (x INT);' }))).not.toContain('schema-drift');
    expect(ids(detect({ files: [{ name: 'a.csv' }, { name: 'b.txt' }] }))).toEqual([]);
  });

  it('JSON pasted or one JSON file -> json-flattener; two JSON files still mismatch first', () => {
    for (const text of ['{"id": 1, "items": [{"sku": "A"}]}', '  [{"a": 1}, {"a": 2}]', '{"a": 1}\n{"a": 2}\n', '[1, 2, 3]']) {
      expect(ids(detect({ text })), text).toEqual(['json-flattener']);
    }
    for (const name of ['orders.json', 'events.JSONL', 'e.ndjson']) expect(ids(detect({ files: [{ name }] }))).toEqual(['json-flattener']);
    expect(ids(detect({ files: [{ name: 'a.json' }, { name: 'b.json' }] }))).toEqual(['mismatch']);
  });

  it.each([
    `SELECT PARSE_JSON('{"id": 1}') AS j`,
    `INSERT INTO t VALUES ('[{"a": 1}]');`,
    'SELECT * FROM [dbo].[orders]',
    '{"a": 1,',
    '[not json]',
    '{a: 1}',
  ])('not JSON as a whole -> no json-flattener: %s', (text) => {
    expect(ids(detect({ text }))).not.toContain('json-flattener');
  });

  it.each([
    'CREATE MULTISET TABLE t (a INT)',
    'CREATE VOLATILE TABLE t AS (SELECT 1) WITH DATA',
    'SEL a FROM t',
    'select ZEROIFNULL(x) from t',
    'name VARCHAR(10) NOT CASESPECIFIC',
  ])('Teradata signal -> landmines: %s', (sql) => {
    const r = detect({ text: sql });
    expect(ids(r)[0]).toBe('migration-landmines');
    expect(r[0].reason).toMatch(/Teradata/);
  });

  it.each([
    'SELECT * FROM [dbo].[orders]',
    'SELECT GETDATE()',
    'SELECT * FROM orders WITH (NOLOCK)',
    'SELECT TOP 10 * FROM orders',
  ])('SQL Server signal -> landmines: %s', (sql) => {
    const r = detect({ text: sql });
    expect(ids(r)[0]).toBe('migration-landmines');
    expect(r[0].reason).toMatch(/SQL Server/);
  });

  it('QUALIFY alone is not a Teradata signal', () => {
    expect(ids(detect({ text: 'SELECT * FROM t QUALIFY ROW_NUMBER() OVER (ORDER BY a) = 1' }))).toEqual([]);
  });

  it('words merely containing SEL do not trigger', () => {
    expect(ids(detect({ text: 'SELECT a FROM vessel' }))).toEqual([]);
  });

  it.each([
    'airflow dags backfill -s 2026-01-01 -e 2026-02-01 my_dag',
    'dbt run --select orders',
    'dbt build -s +customers',
    'from 2026-01-01 to 2026-04-01',
  ])('backfill signal -> backfill-planner: %s', (cmd) => {
    expect(ids(detect({ text: cmd }))).toContain('backfill-planner');
  });

  it('one date is not enough for backfill', () => {
    expect(ids(detect({ text: 'since 2026-01-01' }))).toEqual([]);
  });

  it('other SQL with WITH ... AS ( -> flow diagram, then landmines', () => {
    expect(ids(detect({ text: 'WITH recent AS (SELECT * FROM orders) SELECT * FROM recent' }))).toEqual([
      'sql-flow-diagram',
      'migration-landmines',
    ]);
  });

  it('Teradata SQL with a CTE suggests landmines first, not the flow diagram', () => {
    expect(ids(detect({ text: 'WITH x AS (SEL a FROM t) SEL * FROM x' }))).toEqual(['migration-landmines']);
  });

  it('an error or log -> error translator; plain SQL does not trigger it', () => {
    for (const t of ['psycopg2.errors.UniqueViolation: duplicate key', 'Traceback (most recent call last):\n  x', 'ERROR:  relation "orders" does not exist', 'SQL compilation error:\nfoo', 'Database Error in model fct_orders']) {
      expect(detect({ text: t }).map((s) => s.toolId), t).toContain('error-translator');
    }
    expect(detect({ text: 'SELECT [CUSTOMER_ID], error_count FROM [dbo].[ORDERS]' }).map((s) => s.toolId)).not.toContain('error-translator');
  });
  it('nothing recognized -> no suggestions, no throw', () => {
    expect(detect({ text: 'hello world' })).toEqual([]);
    expect(detect({})).toEqual([]);
  });

  it('every suggested id exists in the registry', () => {
    const all = [
      detect({ files: [{ name: 'a.csv' }, { name: 'b.csv' }] }),
      detect({ text: 'SEL 1; dbt run; WITH a AS (SELECT 1) SELECT 1' }),
      detect({ text: 'WITH a AS (SELECT 1) SELECT 1' }),
    ].flat();
    for (const s of all) expect(tools.map((t) => t.id)).toContain(s.toolId);
  });
});
