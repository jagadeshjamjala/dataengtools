import { describe, expect, it } from 'vitest';
import { compare, suggestKeys, suggestMapping, summarize, type CauseId } from '../src/tools/mismatch/logic/compare';
import { parseTs } from '../src/tools/mismatch/logic/parse';
import { causePair, duplicateTotalPair, examplePair, mixedPair, randomPair, shiftPair, table, toCsv, typePair } from '../src/tools/mismatch/fixtures/pairs';
import { parseJson } from '../src/tools/mismatch/logic/json';
import { kindOf } from '../src/tools/mismatch/logic/profile';
import { typeSentence } from '../src/tools/mismatch/logic/sentences';
import { summarizeTotal } from '../src/tools/mismatch/logic/compare';
import { toMarkdown } from '../src/tools/mismatch/logic/markdown';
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
    expect(r.types.map((t) => [t.a, t.count, t.samples])).toEqual([['quantity', 2, ['N/A']]]);
    expect(r.totals.map((t) => t.a)).toEqual(['unit_price']); // zip_code has leading zeros: a code, never summed
    expect(summarizeTotal(r.totals[0])).toMatch(/comes from keys only in B\.$/);
  });
});

const sumParts = (t: { parts: { amount: number }[] }) => t.parts.reduce((s, p) => s + p.amount, 0);

describe('JSON input', () => {
  it('reads an array of objects, keeping numbers as written and flattening nested objects', () => {
    const t = parseJson('[{"id": 12345678901234567890, "price": 10.50, "ok": true, "customer": {"name": "Ava"}, "tags": [1, 2]}, {"id": 2, "note": null}]', 'o.json');
    expect(t.columns).toEqual(['id', 'price', 'ok', 'customer.name', 'tags', 'note']);
    expect(t.data.map((c) => c[0])).toEqual(['12345678901234567890', '10.50', 'true', 'Ava', '[1,2]', null]);
    expect(t.data.map((c) => c[1])).toEqual(['2', null, null, null, null, null]);
  });
  it('reads a single pretty-printed object as one row', () => {
    const t = parseJson('{\n  "customer_id": 7,\n  "address": {\n    "zip": "06103"\n  },\n  "orders": [\n    { "order_id": "A-1", "amount": 120.50 }\n  ]\n}\n', 'c.json');
    expect(t.rows).toBe(1);
    expect(t.columns).toEqual(['customer_id', 'address.zip', 'orders']);
    expect(t.data.map((c) => c[0])).toEqual(['7', '06103', '[{"order_id":"A-1","amount":120.50}]']); // numbers in lists keep their written form
  });
  it('reads NDJSON and says which line is broken', () => {
    expect(parseJson('{"a":1}\n\n{"a":2}\n', 'x.ndjson').data[0]).toEqual(['1', '2']);
    expect(() => parseJson('{"a":1}\n{a:2}', 'x.ndjson')).toThrow(/line 2 is not valid JSON/);
    expect(() => parseJson('[1, 2]', 'x.json')).toThrow(/record 1 is not an object/);
    expect(() => parseJson('{"rows": []', 'x.json')).toThrow();
  });
  it('a JSON pair gives the same report as the same data as CSV', () => {
    const { a, b } = examplePair();
    const toJson = (t: Table) => JSON.stringify(Array.from({ length: t.rows }, (_, r) => Object.fromEntries(t.columns.map((c, i) => [c, t.data[i][r]]))));
    const [ja, jb] = [parseJson(toJson(a), 'a.json'), parseJson(toJson(b), 'b.json')];
    const keys: [string, string][] = [['order_id', 'order_id']];
    const strip = (r: ReturnType<typeof compare>) => JSON.stringify(r);
    expect(strip(compare(ja, jb, keys, suggestMapping(ja, jb)))).toBe(strip(compare(a, b, keys, suggestMapping(a, b))));
    expect(toCsv(a).length).toBeGreaterThan(0);
  });
});

describe('lists of objects (nested JSON)', () => {
  const rec = (id: number, zip: string, orders: [string, string, string][]) =>
    JSON.stringify({ customer_id: id, zip, orders: orders.map(([order_id, amount, status]) => ({ order_id, amount: Number(amount), status })) })
      .replace(/"amount":(\d+)/g, (m, x) => m); // amounts stay numbers
  const A = [rec(1001, '06103', [['A-501', '120.5', 'shipped'], ['A-502', '75', 'pending']]), rec(1002, '06110', [['B-1', '10', 'shipped']])].join('\n');
  const B = [rec(1001, '06105', [['A-502', '75', 'pending'], ['A-501', '120.5', 'delivered'], ['A-503', '5', 'new']]), rec(1002, '06110', [['B-1', '10', 'SHIPPED']])].join('\n');
  const a = parseJson(A, 'v1.ndjson');
  const b = parseJson(B, 'v2.ndjson');
  const r = compare(a, b, [['customer_id', 'customer_id']], suggestMapping(a, b));

  it('compares list items by their id, not their position, and keeps the list out of the parent diff', () => {
    expect(r.columns.map((c) => c.a)).toEqual(['zip']);
    expect(r.nested.map((n) => [n.a, n.itemKey])).toEqual([['orders', 'order_id']]);
    const items = r.nested[0].report;
    expect([items.rows, items.matched, items.orphans.onlyB, items.orphans.samplesB]).toEqual([{ a: 3, b: 4 }, 3, 1, [['1001', 'A-503']]]);
    const status = items.columns.find((c) => c.a === 'status')!;
    expect(summarize(status)).toBe('2 rows differ in status. 1 (50%) upper/lower case. 1 unexplained.');
    expect(status.unexplained.samples).toEqual([{ key: ['1001', 'A-501'], a: 'shipped', b: 'delivered' }]);
    expect(items.schema).toEqual({ onlyA: [], onlyB: [] }); // list position is not reported as a column
    expect(items.totals[0]).toMatchObject({ a: 'amount', parts: [{ label: 'Keys only in B', amount: -5 }] });
  });

  it('falls back to list position when no field identifies items, and says so', () => {
    const x = parseJson('{"id":1,"tags":[{"t":"a"},{"t":"a"}]}', 'x.json');
    const y = parseJson('{"id":1,"tags":[{"t":"a"},{"t":"b"}]}', 'y.json');
    const n = compare(x, y, [['id', 'id']], suggestMapping(x, y)).nested[0];
    expect(n.itemKey).toBe('#');
    expect(n.report.columns[0].unexplained.samples).toEqual([{ key: ['1', '2'], a: 'a', b: 'b' }]);
    expect(toMarkdown(compare(x, y, [['id', 'id']], suggestMapping(x, y)), 'x', 'y')).toContain('matched on position in the list');
  });

  it('leaves lists of plain values (tags) as text', () => {
    const x = parseJson('{"id":1,"tags":["premium","news"]}', 'x.json');
    const y = parseJson('{"id":1,"tags":["premium"]}', 'y.json');
    const rr = compare(x, y, [['id', 'id']], suggestMapping(x, y));
    expect([rr.nested.length, rr.columns.map((c) => c.a)]).toEqual([0, ['tags']]);
  });
});

describe('types, shifts and totals', () => {
  it('infers the narrowest kind', () => {
    expect(kindOf(['1', '2.50', null, ' '])).toBe('number');
    expect(kindOf(['2026-01-02', '03/04/2026'])).toBe('date');
    expect(kindOf(['true', 'FALSE'])).toBe('boolean');
    expect(kindOf(['1', 'N/A'])).toBe('text');
    expect(kindOf([null, ''])).toBe('empty');
  });
  it('reports a type mismatch with the values that do not fit, as certain', () => {
    const { a, b } = typePair();
    const r = compare(a, b, [['order_id', 'order_id']], suggestMapping(a, b));
    expect(r.types).toEqual([{ a: 'amount', b: 'amount', kindA: 'number', kindB: 'text', side: 'B', count: 3, of: 30, samples: ['N/A', '-'] }]);
    expect(typeSentence(r.types[0])).toBe('amount has different types: numbers in A, text in B. In B, 3 of 30 values are not numbers, unlike A.');
    expect(r.totals).toEqual([]); // no totals for a column that is not numeric on both sides
  });
  it('flags NULL-rate and average shifts as things to check', () => {
    const { a, b } = shiftPair();
    const r = compare(a, b, [['order_id', 'order_id']], suggestMapping(a, b));
    const shifts = Object.fromEntries(r.profiles.map((p) => [p.a, p.shifts]));
    expect(shifts.discount).toEqual(['NULL or blank: 0.0% in A, 25.0% in B.']);
    expect(shifts.amount).toEqual(['Average: 100.00 in A, 130.00 in B (+30.0%).']);
    expect(shifts.order_id).toEqual([]);
  });
  it('splits a total exactly, and names duplicate keys as the largest share', () => {
    const { a, b } = duplicateTotalPair();
    const r = compare(a, b, [['order_id', 'order_id']], suggestMapping(a, b));
    const [t] = r.totals;
    expect(t.parts).toEqual([
      { label: 'Duplicate keys', amount: expect.closeTo(-510, 6) },
      { label: 'Rounding', amount: expect.closeTo(-0.004, 6) },
    ]);
    expect(sumParts(t)).toBeCloseTo(t.sumA - t.sumB, 6);
    expect(summarizeTotal(t)).toBe('Total revenue: 2,190.000 in A, 2,700.004 in B (A − B = -510.004). The largest share (100%) comes from duplicate keys.');
  });
  it('parts always add up to the difference (example and random data)', () => {
    for (const { a, b } of [examplePair(), duplicateTotalPair(), causePair('sign-scale'), causePair('rounding')]) {
      const keys: [string, string][] = [[a.columns[0], b.columns[0]]];
      for (const t of compare(a, b, keys, suggestMapping(a, b)).totals) expect(sumParts(t)).toBeCloseTo(t.sumA - t.sumB, 6);
    }
  });
  it('the copied summary includes types, totals and shifts, but no row values', () => {
    const { a, b } = examplePair();
    const md = toMarkdown(compare(a, b, [['order_id', 'order_id']], suggestMapping(a, b)), 'a.csv', 'b.csv');
    expect(md).toContain('quantity has different types');
    expect(md).toContain('Total unit_price:');
    expect(md).not.toContain('N/A');
    expect(md).not.toContain('Ava Patel');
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
