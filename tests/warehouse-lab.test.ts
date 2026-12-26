import { createHash } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { causes } from '../src/practice/causes';
import { generate, rng, toTables, YEAR_START } from '../src/practice/lab/generate';
import { compare } from '../src/practice/lab/grade';
import { build, causesRight, plantedTables, runUser, submit, type Built, type LabDb, type Scenario } from '../src/practice/lab/lab';
import { scenarios } from '../src/practice/lab/scenarios';
import { dollars } from '../src/practice/lab/scenarios/format';
import { overstatement, revenueTooHigh } from '../src/practice/lab/scenarios/revenue-too-high';
import { lateCounts } from '../src/practice/lab/scenarios/late-counts';
import { regionGap } from '../src/practice/lab/scenarios/region-gap';
import { labDb } from './helpers/duckdbNode';

const hash = (s: Scenario | number) =>
  (typeof s === 'number' ? toTables(generate(s)) : plantedTables(s)).map((t) => `${t.name}:${createHash('sha256').update(t.csv).digest('hex')}`);

describe('generator', () => {
  it('gives identical tables for the same seed, and different ones for another seed', () => {
    expect(hash(7)).toEqual(hash(7));
    expect(hash(7)).not.toEqual(hash(8));
    for (const s of scenarios) expect(hash(s), s.id).toEqual(hash(s));
  });
  it('has the brief’s sizes', () => {
    const t = Object.fromEntries(toTables(generate(1)).map((x) => [x.name, x.rows]));
    expect(t.customers).toBe(2000);
    expect(t.customer_dim).toBe(2300);
    expect(t.orders).toBe(20000);
    expect(t.payments).toBeGreaterThan(20_500);
    expect(t.payments).toBeLessThan(21_500);
    expect(t.daily_order_counts).toBe(365);
  });
  it('mulberry32 stays in [0, 1) and int() is inclusive', () => {
    const r = rng(42);
    const xs = Array.from({ length: 10_000 }, () => r.int(1, 3));
    expect(new Set(xs)).toEqual(new Set([1, 2, 3]));
    expect(Array.from({ length: 1000 }, () => r.next()).every((x) => x >= 0 && x < 1)).toBe(true);
  });
});

describe('grading (pure)', () => {
  const R = (rows: (string | null)[][], columns = rows[0]?.map((_, i) => `c${i}`) ?? ['c0']) => ({ columns, rows });
  const set = { type: 'resultSet' as const, tolerance: 0.01 };
  it('compares numbers within the tolerance and ignores row order and column names', () => {
    expect(compare(R([['West', '10.004'], ['East', '5']], ['a', 'b']), R([['East', '5.00'], ['West', '10.00']], ['region', 'rev']), set)).toEqual({ ok: true });
  });
  it('says what differs, not the answer', () => {
    expect(compare(R([['East', '5']]), R([['East', '5'], ['West', '1']]), set)).toEqual({ ok: false, message: 'Your result has 1 row; expected 2.' });
    expect(compare(R([['East']]), R([['East', '5']]), set)).toEqual({ ok: false, message: 'Your result has 1 column; expected 2.' });
    expect(compare(R([['East', '317.40']]), R([['East', '5.00']]), set)).toEqual({ ok: false, message: "Row 'East' is off by 312.40 in column 2." });
    expect(compare(R([['North', '5']]), R([['East', '5']]), set)).toEqual({ ok: false, message: "There is no row for 'East' in your result." });
    expect(compare(R([['9']]), R([['10']]), { type: 'value', tolerance: 0.01 })).toEqual({ ok: false, message: 'Not the right number: yours is too low.' });
  });
  it('matches rows as a multiset when the first column is not a key', () => {
    expect(compare(R([['a', '1'], ['a', '2']]), R([['a', '2'], ['a', '1']]), set)).toEqual({ ok: true });
    expect(compare(R([['a', '1'], ['a', '1']]), R([['a', '2'], ['a', '1']]), set)).toEqual({ ok: false, message: '1 row of yours does not match an expected row.' });
  });
  it('formats dollars', () => {
    expect(dollars('1234567.8')).toBe('$1,234,567.80');
    expect(dollars('12.34')).toBe('$12.34');
  });
});

// One fresh DuckDB per scenario, locked down after the build as in the browser.
const built = new Map<string, { db: LabDb; b: Built; ms: number }>();
beforeAll(async () => {
  for (const s of scenarios) {
    const db = await labDb();
    const t0 = performance.now();
    const b = await build(s, db);
    built.set(s.id, { db, b, ms: performance.now() - t0 });
    db.lockdown();
  }
}, 120_000);
const ctx = (s: Scenario) => built.get(s.id)!;

describe('every scenario', () => {
  for (const s of scenarios) {
    it(`${s.id}: the reference passes, the schema is listed, and the links are live`, async () => {
      const { db, b, ms } = ctx(s);
      expect(ms, 'build time in Node').toBeLessThan(3000);
      expect(b.expected.rows.length).toBeGreaterThan(0);
      expect(await submit(s.answer.referenceSql, s, b, db)).toEqual({ ok: true });
      expect(await submit(`${s.answer.referenceSql};`, s, b, db)).toEqual({ ok: true });
      expect(b.schema.map((t) => t.name)).toEqual(expect.arrayContaining(['customers', 'customer_dim', 'orders', 'payments', 'daily_order_counts']));
      expect(s.brief(b.facts)).not.toMatch(/undefined|NaN|\$\./);
      expect(causes[s.realTool].tool).not.toBe('');
      expect(s.followUp.options).toEqual(expect.arrayContaining(s.followUp.answer));
      expect(causesRight(s.followUp.answer, s)).toBe(true);
    });
  }
  it('refuses a non-SELECT or a broken query as a submission, with a message', async () => {
    const { db, b } = ctx(revenueTooHigh);
    expect(await submit('DELETE FROM payments', revenueTooHigh, b, db)).toEqual({ ok: false, message: 'Submit one SELECT query (WITH … is fine).' });
    expect(await submit('SELECT 1; SELECT 2', revenueTooHigh, b, db)).toMatchObject({ ok: false });
    expect(await submit('SELECT nope FROM orders', revenueTooHigh, b, db)).toMatchObject({ ok: false, message: expect.stringMatching(/^Your query failed: /) });
    // A timeout is not a wrong answer: it reaches the caller, which rebuilds the engine.
    const timeout = Object.assign(new Error('stopped'), { name: 'Timeout' });
    const slowDb: LabDb = { register: db.register, query: async (q) => { if (q.startsWith('SELECT COLUMNS')) throw timeout; return db.query(q); } };
    await expect(submit('SELECT 1', revenueTooHigh, b, slowDb)).rejects.toBe(timeout);
  });
});

describe('Scenario 1: revenue is too high', () => {
  it("the brief's % matches a fresh calculation from the generated data", () => {
    const w = generate(revenueTooHigh.seed);
    revenueTooHigh.plant(w, rng(revenueTooHigh.seed + 1));
    const dec = new Set(w.orders.filter((o) => o.created_at >= Date.UTC(2026, 11, 1)).map((o) => o.order_id));
    const ps = w.payments.filter((p) => dec.has(p.order_id));
    const cents = (xs: typeof ps) => xs.reduce((a, p) => a + p.amount, 0);
    const finance = cents(ps.filter((p) => p.status === 'succeeded')), dashboard = cents(ps);
    const pct = (((dashboard - finance) / finance) * 100).toFixed(1);
    const { b } = ctx(revenueTooHigh);
    expect(Math.round(Number(b.facts.finance) * 100)).toBe(finance);
    expect(overstatement(b.facts.finance, b.facts.dashboard)).toBe(pct);
    expect(revenueTooHigh.brief(b.facts)).toContain(`which is ${pct}% higher`);
    // About 6% of paid orders got a failed attempt first.
    const failedFirst = new Set(w.payments.filter((p) => p.status === 'failed' && w.orders[p.order_id - 1].status !== 'cancelled').map((p) => p.order_id)).size;
    expect(failedFirst / w.orders.filter((o) => o.status !== 'cancelled').length).toBeCloseTo(0.06, 1);
  });
  it('the dashboard number fails grading', async () => {
    const { db, b } = ctx(revenueTooHigh);
    expect(await submit("SELECT SUM(revenue) FROM fct_revenue WHERE order_date >= '2026-12-01'", revenueTooHigh, b, db)).toEqual({ ok: false, message: 'Not the right number: yours is too high.' });
  });
});

describe('Scenario 2: late data', () => {
  it('about 40 days are undercounted, and the snapshot is right everywhere else', async () => {
    const { b } = ctx(lateCounts);
    expect(b.expected.rows.length).toBeGreaterThanOrEqual(25);
    expect(b.expected.rows.length).toBeLessThanOrEqual(40);
    expect(b.expected.rows.some((r) => r[0]!.startsWith('2026-11'))).toBe(true);
    expect(b.expected.rows.every((r) => Number(r[1]) > 0)).toBe(true);
  });
  it('counting by ingestion date instead fails grading', async () => {
    const { db, b } = ctx(lateCounts);
    const wrong = 'SELECT CAST(created_at AS DATE), COUNT(*) FROM orders WHERE CAST(ingested_at AS DATE) > CAST(created_at AS DATE) GROUP BY 1';
    expect(await submit(wrong, lateCounts, b, db)).toMatchObject({ ok: false, message: expect.stringMatching(/^Your result has \d+ rows; expected \d+\.$/) });
  });
});

describe('Scenario 3: two problems that partly cancel', () => {
  const Q4 = "o.status = 'completed' AND o.created_at >= '2026-10-01' AND o.created_at < '2027-01-01'";
  it('the total is only slightly off', () => {
    const { b } = ctx(regionGap);
    const off = Math.abs(Number(b.facts.byRegion) / Number(b.facts.total) - 1);
    expect(off).toBeGreaterThan(0.005);
    expect(off).toBeLessThan(0.06);
  });
  it('the view itself fails', async () => {
    const { db, b } = ctx(regionGap);
    expect(await submit('SELECT region, revenue FROM rev_by_region', regionGap, b, db)).toEqual({ ok: false, message: 'Your result has 4 rows; expected 5.' });
  });
  it('fixing only the history join still fails: the unmatched orders are missing', async () => {
    const { db, b } = ctx(regionGap);
    const onlyScd = `SELECT d.region, SUM(o.amount) FROM orders o JOIN customer_dim d ON d.customer_id = o.customer_id
      AND CAST(o.created_at AS DATE) BETWEEN d.valid_from AND COALESCE(d.valid_to, DATE '9999-12-31') WHERE ${Q4} GROUP BY 1`;
    expect(await submit(onlyScd, regionGap, b, db)).toEqual({ ok: false, message: 'Your result has 4 rows; expected 5.' });
  });
  it('fixing only the inner join still fails: a region is off', async () => {
    const { db, b } = ctx(regionGap);
    const onlyLeft = `SELECT COALESCE(d.region, 'Unknown'), SUM(o.amount) FROM orders o LEFT JOIN customer_dim d ON d.customer_id = o.customer_id WHERE ${Q4} GROUP BY 1`;
    expect(await submit(onlyLeft, regionGap, b, db)).toMatchObject({ ok: false, message: expect.stringMatching(/^Row '(East|West|North|South)' is off by \d+\.\d\d in column 2\.$/) });
  });
  it('the follow-up needs both causes', () => {
    expect(causesRight(['SCD_HISTORY'], regionGap)).toBe(false);
    expect(causesRight(['SCD_HISTORY', 'FANOUT'], regionGap)).toBe(false);
    expect(causesRight(['LEFT_TO_INNER', 'SCD_HISTORY'], regionGap)).toBe(true);
  });
});

describe('running what the user types', () => {
  it('a SELECT shows the first 1,000 rows and the full count; other statements just run', async () => {
    const db = await labDb();
    await build(lateCounts, db);
    db.lockdown();
    const r = await runUser('SELECT order_id, created_at FROM orders ORDER BY order_id', db);
    expect(r.total).toBe(20000);
    expect(r.rows).toHaveLength(1000);
    expect(r.rows[0]).toEqual(['1', expect.stringMatching(/^2026-01-01 /)]);
    expect((await runUser('DROP TABLE orders', db)).changed).toBe(true);
    await expect(runUser('SELECT * FROM orders', db)).rejects.toThrow(/orders/);
    // Locked down: a query can't read files or change settings.
    await expect(runUser("SELECT * FROM read_csv('orders.csv')", db)).rejects.toThrow();
    await expect(runUser('SET enable_external_access = true', db)).rejects.toThrow();
    expect(YEAR_START).toBe(Date.UTC(2026, 0, 1));
  });
});
