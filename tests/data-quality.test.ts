import { describe, expect, test } from 'vitest';
import { analyze } from '../src/tools/data-quality/logic/analyze';
import { NOT_EVALUATED, RULES } from '../src/tools/data-quality/logic/checks';
import { loadCsv, loadJson, loadText } from '../src/tools/data-quality/logic/load';
import { profileColumn, shape } from '../src/tools/data-quality/logic/profile';
import { toJson, toMarkdown } from '../src/tools/data-quality/logic/report';
import { sensitiveColumn } from '../src/tools/data-quality/logic/sensitive';
import { EXAMPLE } from '../src/tools/data-quality/fixtures/example';

const O = { today: '2026-12-13', nullShare: 0.5, outlierK: 3 };
const run = (csv: string) => analyze(loadCsv(csv, 't.csv').table, O);
const rules = (csv: string) => run(csv).findings.map((f) => f.rule);
const csv = (header: string, rows: (string | number)[]) => `${header}\n${rows.join('\n')}\n`;
const range = (n: number, f: (i: number) => string | number) => Array.from({ length: n }, (_, i) => f(i));
const day = (n: number) => new Date(Date.UTC(2026, 0, 1 + n)).toISOString().slice(0, 10);

// Every evaluated rule: one input that fires it, one that stays quiet.
const CASES: Record<string, [fires: string, quiet: string]> = {
  'DQ-001': [csv('a,b', range(3, (i) => `${i},`)), csv('a,b', range(3, (i) => `${i},x`))],
  'DQ-002': [csv('a,b', range(10, (i) => `${i},${i < 3 ? 'x' : ''}`)), csv('a,b', range(10, (i) => `${i},${i < 8 ? 'x' : ''}`))],
  'DQ-003': [csv('a,b', ['1,x', '2,y', '1,x']), csv('a,b', ['1,x', '2,y', '1,z'])],
  'DQ-004': [csv('order_id', [...range(20, (i) => i), 5]), csv('order_id', range(20, (i) => i))],
  'DQ-005': [csv('qty', [...range(9, (i) => i), 'two']), csv('qty', range(10, (i) => i))],
  'DQ-006': [csv('a,b', range(3, (i) => `${i},web`)), csv('a,b', range(3, (i) => `${i},w${i % 2}`))],
  'DQ-007': [csv('amount', [...range(9, (i) => i + 1), -3]), csv('balance', range(10, (i) => i - 5))],
  'DQ-008': [csv('v', [...range(30, (i) => 10 + (i % 7)), 5000]), csv('v', range(30, (i) => 10 + (i % 7)))],
  'DQ-009': [csv('email', ['a@x.com', 'b@x', 'c@x.com']), csv('email', ['a@x.com', 'b@x.org', ''])],
  'DQ-010': [csv('d', ['2026-01-01', '2026-02-30', '2026-03-01']), csv('d', ['2026-01-01', '2024-02-29', '2026-03-01'])],
  'DQ-011': [csv('created_at', ['2026-01-01', '2027-01-01']), csv('created_at', ['2026-01-01', '2026-12-13'])],
  'DQ-012': [csv('d', range(20, (i) => day(i < 10 ? i : i + 1))), csv('d', range(20, (i) => day(i)))],
  'DQ-013': [csv('city', range(12, (i) => ['Paris', 'paris', 'Rome'][i % 3])), csv('city', range(12, (i) => ['Paris', 'Rome'][i % 2]))],
  'DQ-014': [csv('a', ['x', 'y ', 'z']), csv('a', ['x', 'y', 'z'])],
  'DQ-015': [csv('a,b', ['1,', '2,NULL', '3,x']), csv('a,b', ['1,', '2,', '3,x'])],
  'DQ-017': [csv('id,v', ['1,a', '2,a', '3,b']), csv('id,v', ['1,a', '1,a', '3,b'])],
  'DQ-018': [csv('d', ['2026-01-01', '9999-12-31']), csv('d', ['2026-01-01', '2026-05-01'])],
  'DQ-021': [csv('start_date,end_date', ['2026-01-01,2026-01-05', '2026-02-01,2026-01-05']), csv('start_date,end_date', ['2026-01-01,2026-01-05', '2026-02-01,2026-02-01'])],
  'DQ-022': [
    csv('zip,city', range(30, (i) => (i === 29 ? '10005,Bostn' : `1000${i % 6},C${i % 6}`))),
    csv('zip,city', range(30, (i) => `1000${i % 6},C${i % 6}`)),
  ],
  'DQ-023': [csv('t', [...range(30, () => 'short'), 'x'.repeat(2000)]), csv('t', range(30, () => 'x'.repeat(2000)))],
  'DQ-024': [csv('s', [...range(59, (i) => ['a', 'b', 'c'][i % 3]), 'zz']), csv('s', range(60, (i) => ['a', 'b', 'c'][i % 3]))],
  'DQ-025': [csv('id,email', ['1,a@x.com', '2,b@x.com']), csv('id,colour', ['1,red', '2,blue'])],
};

describe('every rule has a firing and a quiet case', () => {
  for (const r of RULES) {
    if (r.id in NOT_EVALUATED) continue;
    test(r.id, () => {
      expect(CASES[r.id], `${r.id} has no case`).toBeDefined();
      expect(rules(CASES[r.id][0])).toContain(r.id);
      expect(rules(CASES[r.id][1])).not.toContain(r.id);
    });
  }
  test('three rules are listed as not evaluated, with a reason', () => {
    expect(run(csv('a', ['1'])).notEvaluated.map((n) => n.rule)).toEqual(['DQ-016', 'DQ-019', 'DQ-020']);
  });
});

describe('details', () => {
  test('row numbers are 1-based data rows, examples are capped', () => {
    const f = run(csv('email', ['a@x.com', 'b', 'c@x.com', 'd'])).findings.find((x) => x.rule === 'DQ-009')!;
    expect(f.rows).toEqual([2, 4]);
    expect(f.count).toBe(2);
    expect(f.status).toBe('confirmed');
  });
  test('no outliers when most values are identical (IQR 0)', () => {
    expect(rules(csv('v', [...range(29, (i) => (i % 10 ? 10 : 11)), 900]))).not.toContain('DQ-008');
  });
  test('a future due date is a check, not a confirmed error', () => {
    expect(run(csv('due_date', ['2026-01-01', '2030-01-01'])).findings.find((f) => f.rule === 'DQ-011')!.status).toBe('suspected');
  });
  test('the example trips most rules', () => {
    const r = analyze(loadText(EXAMPLE, 'orders.csv').table, O);
    const ids = new Set(r.findings.map((f) => f.rule));
    expect(ids.size).toBeGreaterThanOrEqual(19);
    expect(r.findings[0].severity).toBe('high');
  });
});

describe('profiles', () => {
  test('types, nulls, distinct, numeric stats, null forms', () => {
    const t = loadCsv(csv('n,d,s', ['1,2026-01-01,a', '2,2026-01-02,', '3,2026-01-03,NULL', '10,2026-01-04,a']), 't').table;
    const n = profileColumn(t, 0);
    expect(n.kind).toBe('integer');
    expect(n.numeric).toMatchObject({ min: 1, max: 10, median: 2.5, mean: 4 });
    expect(n.numeric!.histogram.reduce((a, b) => a + b.count, 0)).toBe(4);
    expect(profileColumn(t, 1).kind).toBe('date');
    const s = profileColumn(t, 2);
    expect(s).toMatchObject({ nulls: 2, distinct: 1, nullForms: { '': 1, NULL: 1 } });
  });
  test('shape patterns', () => {
    expect(shape('AB-1234')).toBe('A-9');
    expect(shape('john.smith@x.com')).toBe('a.a@a.a');
  });
});

describe('loading', () => {
  test('headerless CSV gets column names; wrong field counts are skipped and counted', () => {
    const l = loadCsv('1,2\n3,4\n5\n', 'x.csv');
    expect(l.table.columns).toEqual(['column_1', 'column_2']);
    expect(l.malformed).toBe(1);
    expect(l.table.rows).toBe(2);
  });
  test('quoted empty is a value, unquoted empty is null', () => {
    const l = loadCsv('a,b\n"",x\n,y\n', 'x.csv');
    expect(l.table.data[0]).toEqual(['', null]);
  });
  test('JSON and NDJSON', () => {
    expect(loadJson('[{"a":1},{"a":2}]', 'x.json').table.rows).toBe(2);
    expect(loadText('{"a":1}\n{"a":2}\n', 'x.ndjson').table.rows).toBe(2);
  });
});

describe('sensitive', () => {
  test('card numbers need a valid Luhn digit', () => {
    expect(sensitiveColumn('x', ['4111 1111 1111 1111', '5500-0000-0000-0004'])?.category).toBe('card number');
    expect(sensitiveColumn('x', ['4111 1111 1111 1112', '5500-0000-0000-0005'])).toBeNull();
  });
  test('dates are not phone numbers; names alone are a hint', () => {
    expect(sensitiveColumn('d', ['2026-01-01', '2026-01-02'])).toBeNull();
    expect(sensitiveColumn('first_name', ['Ann'])).toMatchObject({ category: 'name', by: 'name' });
  });
});

describe('exports never hold cell values', () => {
  test('Markdown and JSON', () => {
    const r = run(csv('email,city', ['qwerty@x.com,Zanzibarra', 'broken-mail,Zanzibarra', ' qwerty2@x.com,Zanzibarra']));
    for (const s of [toMarkdown(r), toJson(r)]) {
      expect(s).not.toMatch(/qwerty|broken-mail|Zanzibarra/);
      expect(s).toContain('DQ-009');
    }
  });
});

test('hostile input finishes quickly', () => {
  const t0 = performance.now();
  run(csv('a,b', range(5000, (i) => `${'('.repeat(200)}${i},${'9'.repeat(300)}-${i}`)));
  run(csv('d', range(3000, () => '1'.repeat(60) + '-01-01')));
  expect(performance.now() - t0).toBeLessThan(3000);
});
