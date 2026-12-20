import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { NotParquet, readFooter, type Footer, type Sliceable } from '../src/tools/parquet-inspector/logic/footer';
import { columns, drift, findings, schemaTree, THRESHOLDS, type FindingId } from '../src/tools/parquet-inspector/logic/inspect';
import { toDdl, type Dialect } from '../src/tools/parquet-inspector/logic/ddl';
import { EXAMPLE_BASE64 } from '../src/tools/parquet-inspector/fixtures/example';
import { sql } from './helpers/duckdbNode';

const DIR = 'src/tools/parquet-inspector/fixtures';
const bytes = (name: string) => new Uint8Array(readFileSync(`${DIR}/${name}.parquet`));
const footer = async (name: string) => readFooter(new Blob([bytes(name)]));
const ids = async (name: string, fileSize = 1024, t = THRESHOLDS) => findings(await footer(name), fileSize, t).map((f) => f.id);
const GB = 1024 ** 3;

describe('reading the footer', () => {
  test('a 2 GB file: only the head and the tail are read, under 2 seconds', async () => {
    const real = bytes('tiny_row_groups');
    const size = 2 * GB;
    const calls: [number, number][] = [];
    const file: Sliceable = {
      size,
      slice(a, b) {
        calls.push([a, b]);
        // The real file's head at 0 and its tail at the end of the 2 GB; nothing else may be asked for.
        const tailFrom = size - real.length;
        if (b <= 4) return new Blob([real.subarray(a, b)]);
        if (a < tailFrom) throw new Error(`read from the middle of the file: ${a}`);
        return new Blob([real.subarray(a - tailFrom, b - tailFrom)]);
      },
    };
    const t0 = performance.now();
    const f = await readFooter(file);
    expect(performance.now() - t0).toBeLessThan(2000);
    expect(f.rows).toBe(2000);
    expect(f.rowGroups).toHaveLength(20);
    expect(calls.length).toBeLessThanOrEqual(3);
    expect(calls.reduce((a, [x, y]) => a + (y - x), 0)).toBeLessThan(200 * 1024);
  });

  test('a footer bigger than the first tail read takes one more slice', async () => {
    const real = bytes('wide');
    const calls: number[][] = [];
    const blob = new Blob([real]);
    const f = await readFooter({ size: blob.size, slice: (a, b) => { calls.push([a, b]); return blob.slice(a, b); } });
    expect(f.footerBytes).toBeGreaterThan(64 * 1024);
    expect(f.schema).toHaveLength(801);
    expect(calls).toHaveLength(3);
  });

  test("not Parquet: a clear message, never a crash", async () => {
    const csv = new TextEncoder().encode('order_id,amount\n1,10.50\n2,3.25\n');
    await expect(readFooter(new Blob([csv]))).rejects.toThrow("This isn't a Parquet file (missing PAR1 marker).");
    await expect(readFooter(new Blob([]))).rejects.toThrow('This file is empty.');
    await expect(readFooter(new Blob([new Uint8Array([1, 2, 3])]))).rejects.toThrow(NotParquet);
    const lying = new Uint8Array([...new TextEncoder().encode('PAR1'), 9, 9, 9, 9, 0xff, 0xff, 0xff, 0x7f, ...new TextEncoder().encode('PAR1')]);
    await expect(readFooter(new Blob([lying]))).rejects.toThrow(/footer length is larger than the file/);
  });

  test('a damaged footer is an error message, never a hang or another kind of error', async () => {
    const real = bytes('nested');
    const len = new DataView(real.buffer, real.byteOffset + real.length - 8, 4).getUint32(0, true);
    let seed = 42;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    for (let i = 0; i < 300; i++) {
      const b = real.slice();
      for (let k = 0; k < 3; k++) b[real.length - 8 - len + Math.floor(rnd() * len)] = Math.floor(rnd() * 256);
      try { await readFooter(new Blob([b])); } catch (e) { expect(e).toBeInstanceOf(NotParquet); }
    }
  });
});

describe('what the footer says', () => {
  test('schema tree, writer, codecs', async () => {
    const f = await footer('nested');
    expect(f.createdBy).toMatch(/^parquet-cpp-arrow version /);
    const tree = schemaTree(f);
    expect(tree.map((x) => x.name)).toEqual(['order_id', 'customer', 'items', 'tags']);
    expect(tree[1].children[1].children.map((x) => x.path.join('.'))).toEqual(['customer.address.city', 'customer.address.zip']);
    expect(columns(await footer('zstd')).every((c) => c.codecs[0] === 'ZSTD')).toBe(true);
  });

  test('statistics as readable values', async () => {
    const c = Object.fromEntries(columns(await footer('snappy')).map((x) => [x.path.join('.'), x]));
    expect([c.order_id.min, c.order_id.max]).toEqual(['1', '2000']);
    expect(c.placed_at.min).toBe('2026-03-01T00:00:00Z');
    expect(c.amount.min).toMatch(/^\d+\.\d\d$/);
    expect(c.order_id.nulls).toBe(0);
    expect(c.order_id.share).toBeGreaterThan(0);
    const ns = columns(await footer('nanos')).find((x) => x.path[0] === 'event_ns')!;
    expect(ns.min).toBe('2026-03-01T00:00:00.000000001Z');
    const d = Object.fromEntries(columns(await footer('decimal')).map((x) => [x.path[0], x]));
    expect([d.small.min, d.small.max]).toEqual(['-3.50', '1.25']);
    expect(d.wide.max).toBe('12345678901234567890.123456');
    expect(columns(await footer('sorted'))[0].min).toBe('2026-01-01');
    expect(columns(await footer('unsigned'))[0].max).toBe('9');
  });
});

// Each finding: a fixture where it fires, and one where it must not. The last test fails if a finding has no case.
const CASES: Record<FindingId, [fires: () => Promise<FindingId[]>, quiet: () => Promise<FindingId[]>]> = {
  PQ01: [() => ids('snappy', 1024), () => ids('snappy', 64 * 1024 ** 2)],
  PQ02: [() => ids('tiny_row_groups'), () => ids('snappy')],
  PQ03: [() => ids('snappy', 1024, { ...THRESHOLDS, hugeRowGroup: 1000 }), () => ids('snappy')],
  PQ04: [() => ids('uncompressed'), () => ids('zstd')],
  PQ05: [() => ids('no_stats'), () => ids('all_null')], // an all-null column has no min/max, and needs none
  PQ06: [() => ids('int96'), () => ids('snappy')],
  PQ07: [() => ids('local_ts'), () => ids('snappy')],
  PQ08: [() => ids('nanos'), () => ids('snappy')],
  PQ09: [() => ids('unsorted'), () => ids('sorted')],
  PQ10: [() => ids('all_null'), () => ids('snappy')],
  PQ11: [() => ids('money_float'), () => ids('snappy')], // snappy's amount is DECIMAL
  PQ12: [() => ids('unsigned'), () => ids('snappy')],
};

describe('findings', () => {
  for (const [id, [fires, quiet]] of Object.entries(CASES)) {
    test(`${id} fires`, async () => expect(await fires()).toContain(id));
    test(`${id} stays quiet`, async () => expect(await quiet()).not.toContain(id));
  }

  test('details: which columns, and only the ones that qualify', async () => {
    const get = async (name: string, id: FindingId) => findings(await footer(name), 1024).find((f) => f.id === id)!;
    expect((await get('money_float', 'PQ11')).columns).toEqual(['unit_price']);
    expect((await get('money_float', 'PQ11')).certainty).toBe('check');
    expect((await get('all_null', 'PQ10')).columns).toEqual(['promo_code']);
    expect((await get('int96', 'PQ05')).columns).toEqual(['placed_at']);
    expect((await get('unsigned', 'PQ12')).columns).toEqual(['id (UINT64)', 'flags (UINT8)']);
    expect((await get('unsorted', 'PQ09')).columns![0]).toMatch(/^event_date \(100% of pairs overlap\)$/);
  });

  test('PQ09 needs at least 3 row groups', async () => {
    expect(await ids('unsorted', 1024, { ...THRESHOLDS, pruningMinRowGroups: 6 })).not.toContain('PQ09');
  });

  test('ranked: higher severity first', async () => {
    const sev = findings(await footer('int96'), 1024).map((f) => f.severity);
    expect(sev).toEqual([...sev].sort((a, b) => ['high', 'medium', 'low'].indexOf(a) - ['high', 'medium', 'low'].indexOf(b)));
  });

  test('every finding has a case', () => {
    expect(Object.keys(CASES).sort()).toEqual(Array.from({ length: 12 }, (_, i) => `PQ${String(i + 1).padStart(2, '0')}`));
  });
});

describe('several files', () => {
  test('schema drift against the first file', async () => {
    const files = [{ name: 'a', footer: await footer('snappy') }, { name: 'b', footer: await footer('int96') }, { name: 'c', footer: await footer('zstd') }];
    const d = drift(files);
    expect(d).toHaveLength(1); // zstd has the same schema
    expect(d[0].changed).toEqual([{ name: 'placed_at', from: 'TIMESTAMP(MICROS, UTC)', to: 'INT96' }]);
    const e = drift([{ name: 'a', footer: await footer('snappy') }, { name: 'b', footer: await footer('nested') }])[0];
    expect(e.added).toEqual(['items', 'tags']);
    expect(e.removed).toEqual(['amount', 'placed_at', 'status']);
  });
});

describe('DDL', () => {
  const all = ['snappy', 'int96', 'nanos', 'local_ts', 'nested', 'decimal', 'all_null', 'money_float', 'unsigned', 'sorted'];

  test('the DuckDB DDL runs in DuckDB for every fixture', async () => {
    for (const name of all) {
      const out = toDdl(schemaTree(await footer(name)), 'pq_check', 'duckdb');
      if ('error' in out) throw new Error(out.error);
      await sql('DROP TABLE IF EXISTS pq_check');
      const r = await sql(out.sql);
      expect('error' in r ? r.error : 'ok', `${name}\n${out.sql}`).toBe('ok');
    }
  });

  for (const d of ['snowflake', 'bigquery', 'databricks', 'duckdb'] as Dialect[]) {
    test(`${d}: snapshot, lossy types marked`, async () => {
      const outs = await Promise.all(['snappy', 'nested', 'int96', 'nanos', 'unsigned', 'decimal', 'local_ts'].map(async (n) => {
        const o = toDdl(schemaTree(await footer(n)), 'orders', d);
        return 'sql' in o ? `-- ${n}\n${o.sql}` : o.error;
      }));
      expect(outs.join('\n\n')).toMatchSnapshot();
    });
  }

  test('names: unsafe column names are skipped and never printed; the table name is checked', async () => {
    const f: Footer = await footer('snappy');
    const renamed = { ...f, schema: f.schema.map((s, i) => (i === 2 ? { ...s, name: 'bad name\n); DROP TABLE x; --' } : s)) };
    const out = toDdl(schemaTree(renamed), 'orders', 'duckdb');
    expect('sql' in out && out.skipped).toBe(1);
    expect('sql' in out && out.sql).not.toContain('DROP');
    expect(toDdl(schemaTree(f), 'orders; DROP', 'duckdb')).toHaveProperty('error');
  });
});

test('the "Try an example" file decodes and has several findings', async () => {
  const b = Uint8Array.from(atob(EXAMPLE_BASE64), (c) => c.charCodeAt(0));
  const f = await readFooter(new Blob([b]));
  expect(findings(f, b.length).map((x) => x.id)).toEqual(expect.arrayContaining(['PQ01', 'PQ02', 'PQ07', 'PQ11']));
});
