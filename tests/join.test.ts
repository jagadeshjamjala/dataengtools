import { describe, expect, it } from 'vitest';
import { analyzeJoin } from '../src/tools/join-explosion/logic/analyze';
import { sentences, toMarkdown } from '../src/tools/join-explosion/logic/sentences';
import { joinSql, validateSql } from '../src/tools/join-explosion/logic/sql';
import { inflatedRevenue, manyToMany, manyToOne, oneToMany, oneToOne } from '../src/tools/join-explosion/fixtures/joins';
import { table } from '../src/tools/mismatch/fixtures/pairs';

describe('relationship types', () => {
  it('1:1 and N:1 never add rows', () => {
    const a = oneToOne();
    expect(analyzeJoin(a.left, a.right, [['customer_id', 'customer_id']], 'inner')).toMatchObject({ relationship: '1:1', rows: { left: 3, after: 3 }, fanOut: { keys: 0, extra: 0 } });
    const b = manyToOne();
    expect(analyzeJoin(b.left, b.right, [['customer_id', 'customer_id']], 'inner', 'revenue')).toMatchObject({
      relationship: 'N:1', rows: { left: 4, after: 4 }, fanOut: { extra: 0 }, measure: { before: '40.00', after: '40.00' },
    });
  });
  it('1:N repeats a left row once per right match', () => {
    const { left, right } = oneToMany();
    const r = analyzeJoin(left, right, [['customer_id', 'customer_id']], 'left');
    expect(r).toMatchObject({ relationship: '1:N', rows: { left: 3, after: 5 }, fanOut: { keys: 1, extra: 2, maxRows: 3 }, unmatched: { leftRows: 1 } });
    expect(r.fanOut.top).toEqual([{ key: ['1'], leftRows: 1, rightRows: 3, extra: 2 }]);
  });
  it('N:M pairs every left copy with every right copy', () => {
    const { left, right } = manyToMany();
    const r = analyzeJoin(left, right, [['product_id', 'product_id']], 'inner');
    expect(r).toMatchObject({ relationship: 'N:M', rows: { left: 3, after: 7 }, leftDuplicateKeys: 1, fanOut: { keys: 1, extra: 4, maxRows: 3 } });
  });
  it('a repeated right key that matches nothing does not make the join unsafe', () => {
    const left = table('o.csv', ['k'], [['1'], ['2']]);
    const right = table('c.csv', ['k', 'x'], [['1', 'a'], ['2', 'b'], ['9', 'c'], ['9', 'd']]);
    expect(analyzeJoin(left, right, [['k', 'k']], 'inner')).toMatchObject({ relationship: '1:1', rows: { after: 2 }, unmatched: { rightKeys: 1, rightRows: 2 } });
  });
});

describe('measure sums are exact', () => {
  it('past 2^53 and at 0.1 + 0.2, the parts add up', () => {
    const left = table('o.csv', ['k', 'q'], [['1', '999999999999999999999'], ['1', '2'], ['2', '0.1'], [null, '0.2'], ['3', '1e3']]);
    const right = table('c.csv', ['k'], [['1'], ['1'], ['2']]);
    const r = analyzeJoin(left, right, [['k', 'k']], 'inner', 'q');
    expect(r.measure).toEqual({ column: 'q', scale: 1, before: '1000000000000000001001.3', fromDuplicates: '1000000000000000000001.0', fromUnmatched: '-1000.2', after: '2000000000000000000002.1' });
    expect(sentences(r).find((x) => x.startsWith('SUM'))).toBe('SUM(q): 1,000,000,000,000,000,001,001.3 before the join, 2,000,000,000,000,000,000,002.1 after (+999,999,999,999,999,999,000.8, +100.0%): +1,000,000,000,000,000,000,001.0 from duplicate keys, −1,000.2 from rows the INNER JOIN drops.');
  });
  it('hostile exponents count as not numbers instead of building huge numbers', () => {
    const r = analyzeJoin(table('o.csv', ['k', 'q'], [['1', '1e999999'], ['1', '5']]), table('c.csv', ['k'], [['1']]), [['k', 'k']], 'inner', 'q');
    expect(r.measure!.before).toBe('5');
  });
});

describe('inflated revenue (the example)', () => {
  const { left, right } = inflatedRevenue();
  const keys: [string, string][] = [['customer_id', 'customer_id']];
  it('reports the exact extra rows and inflation for an INNER JOIN', () => {
    const r = analyzeJoin(left, right, keys, 'inner', 'revenue');
    expect(r.rows).toEqual({ left: 100, right: 25, after: 124 });
    expect(r.relationship).toBe('N:M');
    expect(r.fanOut).toMatchObject({ keys: 4, extra: 25, maxRows: 3 });
    expect(r.fanOut.top[0]).toEqual({ key: ['4'], leftRows: 5, rightRows: 3, extra: 10 });
    expect(r.measure).toEqual({ column: 'revenue', scale: 2, before: '2500.00', after: '3100.00', fromDuplicates: '625.00', fromUnmatched: '-25.00' });
    expect(r.unmatched).toMatchObject({ leftRows: 1, leftNullKey: 1 });
  });
  it('a LEFT JOIN keeps the NULL-key order', () => {
    const r = analyzeJoin(left, right, keys, 'left', 'revenue');
    expect([r.rows.after, r.measure!.after, r.measure!.fromUnmatched]).toEqual([125, '3125.00', '0.00']);
  });
  it('names the columns that make the right table finer than the key', () => {
    expect(analyzeJoin(left, right, keys, 'inner').grain).toEqual({ kind: 'varies', keys: 4, columns: [{ name: 'is_current', keys: 4 }, { name: 'valid_from', keys: 4 }] });
  });
  it('explains it in sentences', () => {
    const s = sentences(analyzeJoin(left, right, keys, 'inner', 'revenue'), 'orders.csv', 'customer_history.csv');
    expect(s).toEqual([
      'The INNER JOIN turns 100 rows of orders.csv into 124 (+24, +24.0%).',
      'Many-to-many (N:M): Keys repeat on both sides, so every left copy pairs with every right copy.',
      '4 join key values appear more than once in customer_history.csv (up to 3 rows each). They add 25 rows.',
      'Rows that share a key in customer_history.csv differ in is_current, valid_from: it is at a finer grain than the join key (for example history or one row per type). Filter it to one row per key, or add the column that tells them apart to the join.',
      'SUM(revenue): 2,500.00 before the join, 3,100.00 after (+600.00, +24.0%): +625.00 from duplicate keys, −25.00 from rows the INNER JOIN drops.',
      '1 row of orders.csv finds no match (1 with a NULL key, which never matches): dropped by the INNER JOIN.',
    ]);
  });
});

describe('details', () => {
  it('spots exact duplicate rows on the right', () => {
    const left = table('o.csv', ['k'], [['1']]);
    const right = table('c.csv', ['k', 'x'], [['1', 'a'], ['1', 'a']]);
    expect(analyzeJoin(left, right, [['k', 'k']], 'inner').grain).toEqual({ kind: 'exact-duplicates', keys: 1 });
  });
  it('flags unmatched keys that would match after trimming, case or leading zeros', () => {
    const left = table('o.csv', ['k'], [['007'], [' ab'], ['x']]);
    const right = table('c.csv', ['k'], [['7'], ['AB'], ['y']]);
    expect(analyzeJoin(left, right, [['k', 'k']], 'inner').unmatched.fixableByNormalizing).toBe(2);
  });
  it('supports composite keys', () => {
    const left = table('o.csv', ['a', 'b'], [['1', 'x'], ['1', 'y']]);
    const right = table('c.csv', ['a', 'b'], [['1', 'x'], ['1', 'x'], ['1', 'y']]);
    expect(analyzeJoin(left, right, [['a', 'a'], ['b', 'b']], 'inner')).toMatchObject({ rows: { after: 3 }, fanOut: { keys: 1, extra: 1 } });
  });
  it('the copied summary has counts and names, no row values', () => {
    const { left, right } = inflatedRevenue();
    const md = toMarkdown(analyzeJoin(left, right, [['customer_id', 'customer_id']], 'inner', 'revenue'), 'orders.csv', 'customer_history.csv');
    expect(md).toContain('They add 25 rows.');
    expect(md).not.toMatch(/Ava|Liam|2025-0/);
  });
});

describe('performance', () => {
  it('100,000 x 10,000 rows in well under the 10 s budget', () => {
    const left = table('orders', ['order_id', 'customer_id', 'revenue'], Array.from({ length: 100_000 }, (_, i) => [String(i), String(i % 10_000), '19.99']));
    const right = table('customers', ['customer_id', 'segment'], Array.from({ length: 10_000 }, (_, i) => [String(i % 9_900), i < 9_900 ? 'A' : 'B']));
    const t0 = performance.now();
    const r = analyzeJoin(left, right, [['customer_id', 'customer_id']], 'left', 'revenue');
    expect(performance.now() - t0).toBeLessThan(2000);
    expect(r.fanOut).toMatchObject({ keys: 100, extra: 1000 });
    expect(r.unmatched.leftRows).toBe(1000);
  });
});

describe('no-files SQL', () => {
  const input = { left: 'sales.orders', right: 'dim.customers', keys: [['customer_id', 'id'] as [string, string]], measure: 'revenue' };
  it('writes the before/after, uniqueness, fan-out and unmatched checks', () => {
    const sql = joinSql(input);
    expect(sql).toContain('(SELECT COUNT(*) FROM sales.orders l JOIN dim.customers r ON l.customer_id = r.id) AS rows_after_inner_join');
    expect(sql).toContain('(SELECT SUM(l.revenue) FROM sales.orders l LEFT JOIN dim.customers r ON l.customer_id = r.id) AS revenue_after_left_join');
    expect(sql).toContain('FROM (SELECT id, COUNT(*) AS n FROM dim.customers WHERE id IS NOT NULL GROUP BY id) g');
    expect(sql).toContain('HAVING COUNT(*) > 1 ORDER BY right_rows DESC;');
    expect(sql).toContain('WHERE r.id IS NULL;');
    expect(joinSql({ ...input, measure: '' })).not.toContain('SUM(l.');
  });
  it('rejects names that could inject SQL', () => {
    expect(validateSql({ ...input, left: 'orders; DROP TABLE x' })[0]).toMatch(/Left table/);
    expect(validateSql({ ...input, keys: [] })).toContain('Add at least one join key pair.');
    expect(validateSql(input)).toEqual([]);
  });
});
