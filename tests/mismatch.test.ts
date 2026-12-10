import { describe, expect, it } from 'vitest';
import { compare, suggestKeys, suggestMapping, summarize, type CauseId } from '../src/tools/mismatch/logic/compare';
import { parseTs } from '../src/tools/mismatch/logic/parse';
import { causePair, examplePair, mixedPair, randomPair, table } from '../src/tools/mismatch/fixtures/pairs';
import type { Table } from '../src/tools/mismatch/logic/types';

const run = (a: Table, b: Table) => {
  const mapping = suggestMapping(a, b);
  const keys = suggestKeys(a, b, mapping).slice(0, 1).map((k) => mapping.find((m) => m[0] === k)!);
  return compare(a, b, keys, mapping);
};

const ids: CauseId[] = ['spaces', 'null-blank', 'case', 'leading-zeros', 'date-format', 'time-zone', 'rounding', 'truncated', 'sign-scale'];

describe('one fixture pair per cause', () => {
  for (const id of ids) {
    it(id, () => {
      const { a, b, changed } = causePair(id);
      const r = run(a, b);
      expect(r.columns).toHaveLength(1);
      const col = r.columns[0];
      expect(col.differing).toBe(changed);
      expect(col.causes.map((c) => [c.id, c.count, c.confidence])).toEqual([[id, changed, 'likely']]);
      expect(col.unexplained.count).toBe(0);
    });
  }
});

describe('mixed and random', () => {
  it('two causes mixed in one column are both identified', () => {
    const { a, b } = mixedPair();
    const col = run(a, b).columns[0];
    expect(col.causes.map((c) => [c.id, c.count])).toEqual([['spaces', 10], ['case', 10]]);
    expect(col.unexplained.count).toBe(0);
  });
  it('an all-random pair is 100% unexplained', () => {
    const { a, b } = randomPair();
    const col = run(a, b).columns[0];
    expect(col.causes).toEqual([]);
    expect(col.unexplained.count).toBe(col.differing);
    expect(col.differing).toBe(200);
  });
});

describe('keys', () => {
  it('suggests unique columns as keys, mapping by name ignoring case', () => {
    const { a, b } = examplePair();
    const m = suggestMapping(a, b);
    expect(m).toContainEqual(['status', 'STATUS']);
    expect(suggestKeys(a, b, m)[0]).toBe('order_id'); // not fully unique (a duplicate in B), but nearly
    expect(suggestKeys(a, b, m.filter((p) => p[0] !== 'order_id'))).not.toContain('customer_name');
    const u = table('u', ['code', 'id'], [['a', '1'], ['b', '2']]);
    expect(suggestKeys(u, u, [['code', 'code'], ['id', 'id']])).toEqual(['id', 'code']);
  });
  it('reports duplicate keys and keeps them out of value comparison', () => {
    const a = table('a', ['id', 'v'], [['1', 'x'], ['1', 'y'], ['2', 'z']]);
    const b = table('b', ['id', 'v'], [['1', 'q'], ['2', 'z']]);
    const r = compare(a, b, [['id', 'id']], [['id', 'id'], ['v', 'v']]);
    expect(r.duplicates.a).toMatchObject({ keys: 1, rows: 2 });
    expect(r.matched).toBe(1);
    expect(r.columns).toEqual([]);
  });
  it('keys on one side only: finds the ones that match after trimming, case or leading zeros', () => {
    const a = table('a', ['id'], [['7'], ['ab'], ['42'], [' x9 '], ['only-a']]);
    const b = table('b', ['id'], [[' 7'], ['AB'], ['0042'], ['X9'], ['only-b']]);
    const r = compare(a, b, [['id', 'id']], [['id', 'id']]);
    expect(r.orphans.keyFixes.map((f) => [f.reason, f.count])).toEqual([['spaces', 1], ['case', 1], ['leading-zeros', 1], ['combined', 1]]);
    expect(r.orphans).toMatchObject({ onlyA: 1, onlyB: 1, samplesA: [['only-a']], samplesB: [['only-b']] });
  });
  it('reports columns on one side only', () => {
    const a = table('a', ['id', 'x'], [['1', '1']]);
    const b = table('b', ['ID', 'y'], [['1', '1']]);
    const r = run(a, b);
    expect(r.schema).toEqual({ onlyA: ['x'], onlyB: ['y'] });
  });
});

describe('cause details', () => {
  it('two offsets an hour apart read as daylight saving', () => {
    const rows = (shift: (i: number) => number) => Array.from({ length: 20 }, (_, i) => [String(i), new Date(Date.UTC(2026, 2, 1 + i, 12) + shift(i) * 3600e3).toISOString().slice(0, 19).replace('T', ' ')]);
    const a = table('a', ['id', 'ts'], rows(() => 0));
    const b = table('b', ['id', 'ts'], rows((i) => (i < 10 ? 5 : 4)));
    const c = run(a, b).columns[0].causes[0];
    expect(c.id).toBe('time-zone');
    expect(c.count).toBe(20);
    expect(c.detail).toMatch(/daylight saving/);
  });
  it('no constant offset: not a time zone shift', () => {
    const a = table('a', ['id', 'ts'], Array.from({ length: 10 }, (_, i) => [String(i), `2026-01-0${(i % 9) + 1} 10:00:00`]));
    const b = table('b', ['id', 'ts'], Array.from({ length: 10 }, (_, i) => [String(i), `2026-01-0${(i % 9) + 1} ${10 + i}:${i * 7 % 60 || 1}:00`.replace(/:(\d):/, ':0$1:')]));
    expect(run(a, b).columns[0].causes.map((c) => c.id)).not.toContain('time-zone');
  });
  it('ambiguous day/month is only possible', () => {
    const a = table('a', ['id', 'd'], [['1', '2026-01-05']]);
    const b = table('b', ['id', 'd'], [['1', '01/05/2026']]);
    expect(run(a, b).columns[0].causes[0]).toMatchObject({ id: 'date-format', confidence: 'possible' });
    expect(parseTs('05/01/2026')!.ms).toHaveLength(2);
    expect(parseTs('25/01/2026')!.ms).toHaveLength(1);
    expect(parseTs('Jan 5, 2026 3:04 PM')!.hasTime).toBe(true);
    expect(parseTs('hello')).toBeNull();
  });
  it('summarizes a column in one sentence', () => {
    const { a, b } = mixedPair();
    expect(summarize(run(a, b).columns[0])).toBe('20 rows differ in customer_name. 10 (50%) leading or trailing spaces, 10 (50%) upper/lower case. 0 unexplained.');
  });
  it('the example pair finds several causes and some unexplained', () => {
    const { a, b } = examplePair();
    const m = suggestMapping(a, b);
    const r = compare(a, b, [['order_id', 'order_id']], m);
    const found = new Set(r.columns.flatMap((c) => c.causes.map((x) => x.id)));
    for (const id of ['spaces', 'case', 'leading-zeros', 'rounding', 'time-zone'] as const) expect(found.has(id), id).toBe(true);
    expect(r.duplicates.b.keys).toBe(1);
    expect(r.orphans.keyFixes[0]).toMatchObject({ reason: 'spaces', count: 1 });
  });
});

describe('performance', () => {
  it('compares two 100,000-row tables in well under the 10 s budget', () => {
    const n = 100_000;
    const mk = (f: (i: number) => string[]) => table('t', ['id', 'name', 'status', 'amount', 'ts', 'zip'], Array.from({ length: n }, (_, i) => f(i)));
    const a = mk((i) => [String(i), `name ${i}`, 'Shipped', (i / 7).toFixed(3), `2026-01-01 ${String(i % 24).padStart(2, '0')}:00:00`, `0${i % 1000}`]);
    const b = mk((i) => [String(i), i % 10 ? `name ${i}` : `name ${i} `, i % 3 ? 'Shipped' : 'SHIPPED', (i / 7).toFixed(2), `2026-01-01 ${String(i % 24).padStart(2, '0')}:00:00`, String(i % 1000)]);
    const t0 = performance.now();
    const r = compare(a, b, [['id', 'id']], suggestMapping(a, b));
    expect(performance.now() - t0).toBeLessThan(4000);
    expect(r.matched).toBe(n);
  });
});

describe('no-export mode', async () => {
  const { profileSql, validateNoExport, splitList } = await import('../src/tools/mismatch/logic/noexport');
  const input = { table: 'sales.orders', keys: ['order_id'], columns: ['status'], numeric: ['amount'], textType: 'VARCHAR(100)' as const };
  it('profiles row count, distinct keys, nulls, min/max and sums', () => {
    const sql = profileSql(input);
    expect(sql).toContain("SELECT 'row_count' AS metric, '*' AS col, CAST(COUNT(*) AS VARCHAR(100)) AS val FROM sales.orders");
    expect(sql).toContain('FROM (SELECT DISTINCT order_id FROM sales.orders) k');
    expect(sql).toContain("CAST(SUM(CASE WHEN status IS NULL THEN 1 ELSE 0 END) AS VARCHAR(100))");
    expect(sql).toContain("'sum' AS metric, 'amount' AS col, CAST(SUM(amount) AS VARCHAR(100))");
    expect(sql).not.toContain("'sum' AS metric, 'status'");
    expect(profileSql({ ...input, textType: 'STRING' })).toContain('AS STRING)');
  });
  it('rejects unsafe names', () => {
    expect(validateNoExport(input)).toEqual([]);
    expect(validateNoExport({ ...input, table: 'x; DROP TABLE y' })).toHaveLength(1);
    expect(validateNoExport({ ...input, columns: ["a'b"] })).toHaveLength(1);
    expect(validateNoExport({ ...input, keys: [] })).toHaveLength(1);
    expect(splitList(' a, b  c,')).toEqual(['a', 'b', 'c']);
  });
});
