// Regression tests for the security review (2026-12-12). Each case is an attack that used to work.
import { describe, expect, it } from 'vitest';
import { isColumnName, isTableName } from '../src/lib/sqlName';
import { plan, type Inputs } from '../src/tools/backfill-planner/logic/plan';
import { fromPaste } from '../src/tools/backfill-planner/logic/fromPaste';
import { isNum, parseTs } from '../src/tools/mismatch/logic/parse';
import { parseJson } from '../src/tools/mismatch/logic/json';
import { joinSql, validateSql } from '../src/tools/join-explosion/logic/sql';
import { validateNoExport } from '../src/tools/mismatch/logic/noexport';

const base: Inputs = {
  start: '2026-01-01', end: '2026-01-15', chunk: 'week', parallel: 1, minutesPerChunk: 30,
  table: 'analytics.orders', dateColumn: 'order_date', job: 'orders_daily', output: 'dbt', timeZone: 'UTC',
} as Inputs;

describe('generated SQL names', () => {
  it('accepts bare and fully quoted parts, up to db.schema.table', () => {
    for (const ok of ['orders', 'analytics.orders', 'db.analytics.orders', '"Orders"', 'analytics."Order$2"', 'tbl_$1']) expect(isTableName(ok), ok).toBe(true);
    expect(isColumnName('"Order Date"')).toBe(false); // spaces never, even quoted
  });
  it('refuses unbalanced quotes, which could swallow the rest of a DELETE … WHERE', () => {
    for (const bad of ['t"', '"t', 'a"b', 'a.b"', '""', 'a..b', 'a.b.c.d', '.a', 'a.', 'a;b', "a'b", 'a b', 'a--b', 'a/*b']) expect(isTableName(bad), bad).toBe(false);
    for (const bad of ['c"', 'a.b', '"c']) expect(isColumnName(bad), bad).toBe(false);
  });
  it('every generator uses the same rule', () => {
    const r = plan({ ...base, output: 'sql', table: 'orders"', dateColumn: '"order_date' });
    expect(r.ok).toBe(false);
    expect(validateNoExport({ table: 'x"', keys: ['id'], columns: [], numeric: [], textType: 'STRING' })).not.toEqual([]);
    expect(validateSql({ left: 'a', right: 'b', keys: [['k"', 'k']], measure: '' })).not.toEqual([]);
    expect(validateSql({ left: 'a', right: 'b', keys: [['a.k', 'k']], measure: '' })).not.toEqual([]); // columns are single names
  });
  it('a quoted measure gives a valid alias', () => {
    expect(joinSql({ left: 'a', right: 'b', keys: [['k', 'k']], measure: '"Revenue"' })).toContain('AS Revenue_before');
  });
});

describe('generated shell commands', () => {
  it('never accepts a job that would be read as an option', () => {
    for (const job of ['--full-refresh', '-y', '-', '--reset-dagruns']) expect(plan({ ...base, job }).ok, job).toBe(false);
  });
  it('single-quotes the job, so * is not expanded by the shell', () => {
    const r = plan({ ...base, job: 'staging.*' });
    expect(r.ok && r.plan.commands[0]).toBe('dbt run --select \'staging.*\' --event-time-start "2026-01-01" --event-time-end "2026-01-08"');
  });
  it('a crafted paste cannot smuggle an option in as the job', () => {
    expect(fromPaste('dbt run --select --full-refresh --event-time-start "2026-01-01"').job).toBeUndefined();
    expect(fromPaste('airflow backfill create --dag-id --reset-dagruns').job).toBeUndefined();
  });
});

describe('hostile file cells do not freeze the tab', () => {
  it('long digit runs and long space runs are rejected fast', () => {
    const t0 = performance.now();
    expect(isNum('1'.repeat(50_000) + 'x')).toBe(false);
    expect(parseTs('2024-01-01 10:00' + ' '.repeat(50_000) + 'x')).toBeNull();
    expect(performance.now() - t0).toBeLessThan(100); // were ~6 s each
  });
  it('the faster number rule accepts the same numbers', () => {
    for (const ok of ['1', '-1', '+1.', '1.5', '.5', '1e9', '1.5E-3', ' 12 ']) expect(isNum(ok), ok).toBe(true);
    for (const bad of ['', '.', '1..2', '1e', 'e1', '1.2.3', '--1', '0x10']) expect(isNum(bad), bad).toBe(false);
  });
});

describe('JSON input', () => {
  it('a value shaped like the internal number marker is just data', () => {
    const t = parseJson('{"id": 1, "price": {"__num": {"x": 1}}}', 'x.json');
    expect(t.columns).toEqual(['id', 'price.__num.x']);
    expect(t.data.map((c) => c[0])).toEqual(['1', '1']);
  });
  it('a __proto__ key stays an ordinary column and pollutes nothing', () => {
    const t = parseJson('[{"__proto__": {"polluted": "yes"}, "a": 1}]', 'x.json');
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(t.columns).toEqual(['__proto__.polluted', 'a']);
  });
});
