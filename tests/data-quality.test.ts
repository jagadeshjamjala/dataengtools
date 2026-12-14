import { describe, expect, test } from 'vitest';
import { expectFindingsFile } from './helpers/findings';
import { analyze } from '../src/tools/data-quality/logic/analyze';
import { RULES } from '../src/tools/data-quality/logic/checks';
import { dbt, pandas, pyspark, sql } from '../src/tools/data-quality/logic/codegen';
import { psi } from '../src/tools/data-quality/logic/compare';
import { evaluate, failedRowsCsv, parseRules, rulesToJson, score, suggestRules, type Rule } from '../src/tools/data-quality/logic/rules';
import type { Table } from '../src/tools/data-quality/../mismatch/logic/types';
import { loadCsv, loadJson, loadText } from '../src/tools/data-quality/logic/load';
import { profileColumn, shape } from '../src/tools/data-quality/logic/profile';
import { toJson, toMarkdown } from '../src/tools/data-quality/logic/report';
import { sensitiveColumn } from '../src/tools/data-quality/logic/sensitive';
import { BASELINE, EXAMPLE, RELATED } from '../src/tools/data-quality/fixtures/example';

const O = { today: '2026-12-13', nullShare: 0.5, outlierK: 3 };
const T = (csv: string, name = 't.csv') => loadCsv(csv, name).table;
const run = (csv: string) => analyze(T(csv), O);
// A case is one CSV, or [main, { baseline?, related? }] for the checks that need a second file.
type Case = string | [string, { baseline?: string; related?: string }];
const rules = (c: Case) => (typeof c === 'string' ? run(c) : analyze(T(c[0]), O, undefined, 0, { baseline: c[1].baseline ? T(c[1].baseline, 'b.csv') : undefined, related: c[1].related ? [T(c[1].related, 'r.csv')] : [] })).findings.map((f) => f.rule);
const csv = (header: string, rows: (string | number)[]) => `${header}\n${rows.join('\n')}\n`;
const range = (n: number, f: (i: number) => string | number) => Array.from({ length: n }, (_, i) => f(i));
const day = (n: number) => new Date(Date.UTC(2026, 0, 1 + n)).toISOString().slice(0, 10);

// Every evaluated rule: one input that fires it, one that stays quiet.
const CASES: Record<string, [fires: Case, quiet: Case]> = {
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
  'DQ-016': [
    [csv('order_id,customer_id', ['1,C1', '2,C2', '3,C9']), { related: csv('customer_id,name', ['C1,a', 'C2,b']) }],
    [csv('order_id,customer_id', ['1,C1', '2,C2', '3,']), { related: csv('customer_id,name', ['C1,a', 'C2,b']) }],
  ],
  'DQ-019': [
    [csv('amount', range(50, (i) => 100 + i)), { baseline: csv('amount', range(50, (i) => i)) }],
    [csv('amount', range(50, (i) => i + 0.5)), { baseline: csv('amount', range(50, (i) => i)) }],
  ],
  'DQ-020': [
    [csv('a', range(10, (i) => i)), { baseline: csv('a', range(20, (i) => i)) }],
    [csv('a', range(19, (i) => i)), { baseline: csv('a', range(20, (i) => i)) }],
  ],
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
    test(r.id, () => {
      expect(CASES[r.id], `${r.id} has no case`).toBeDefined();
      expect(rules(CASES[r.id][0])).toContain(r.id);
      expect(rules(CASES[r.id][1])).not.toContain(r.id);
    });
  }
  test('without a second file, three checks are listed as not evaluated, with a reason', () => {
    expect(run(csv('a', ['1'])).notEvaluated.map((n) => n.rule)).toEqual(['DQ-016', 'DQ-019', 'DQ-020']);
    expect(analyze(T(csv('a', ['1'])), O, 1, 0, { related: [T(csv('b', ['x']))] }).notEvaluated[0].why).toMatch(/no column shares a name/);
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
    expect(expectFindingsFile(toJson(r), 'data-quality').map((f) => f.ruleId)).toContain('DQ-009');
  });
});

test('hostile input finishes quickly', () => {
  const t0 = performance.now();
  run(csv('a,b', range(5000, (i) => `${'('.repeat(200)}${i},${'9'.repeat(300)}-${i}`)));
  run(csv('d', range(3000, () => '1'.repeat(60) + '-01-01')));
  expect(performance.now() - t0).toBeLessThan(3000);
});

describe('baseline and related files', () => {
  test('PSI is 0 for the same shape and grows with the shift', () => {
    expect(psi([10, 10, 10], [20, 20, 20])).toBeCloseTo(0);
    expect(psi([10, 10, 10], [1, 10, 19])).toBeGreaterThan(0.25);
  });
  test('the example finds orphans, a count drop and a distribution change', () => {
    const r = analyze(T(EXAMPLE, 'orders.csv'), O, undefined, 0, { baseline: T(BASELINE, 'last.csv'), related: [T(RELATED, 'customers.csv')] });
    const by = (id: string) => r.findings.filter((f) => f.rule === id);
    expect(by('DQ-016')[0]).toMatchObject({ count: 2, status: 'confirmed', columns: ['customer_id'] });
    expect(by('DQ-020')[0].detail).toMatch(/^80 \u2192 60 rows \(-25\.0%/);
    expect(by('DQ-019').map((f) => f.columns[0])).toContain('amount');
    expect(r.notEvaluated).toEqual([]);
  });
  test('a unique ID column is not a distribution change', () => {
    expect(rules([csv('order_id', range(50, (i) => 1000 + i)), { baseline: csv('order_id', range(50, (i) => i)) }])).not.toContain('DQ-019');
  });
  test('a new category is reported even when the shares barely move', () => {
    const base = csv('s', range(100, (i) => ['a', 'b'][i % 2]));
    expect(rules([csv('s', [...range(99, (i) => ['a', 'b'][i % 2]), 'c']), { baseline: base }])).toContain('DQ-019');
  });
});

describe('rules and score', () => {
  const t = T(csv('id,status,amount,customer_id', ['1,open,10,C1', '2,open,-5,C2', '2,shut,,C9', '4,,500,']));
  const rel = new Map<string, Table>([['customers.csv', T(csv('customer_id', ['C1', 'C2']), 'customers.csv')]]);
  const R = (x: Partial<Rule> & Pick<Rule, 'kind' | 'column'>): Rule => ({ id: x.kind, weight: 1, critical: false, ...x });
  test('each kind counts failing rows; empty values pass all but not_null', () => {
    const f = (r: Rule) => evaluate(r, t, rel).failed;
    expect(f(R({ kind: 'not_null', column: 'status' }))).toBe(1);
    expect(f(R({ kind: 'unique', column: 'id' }))).toBe(2);
    expect(f(R({ kind: 'range', column: 'amount', min: 0, max: 100 }))).toBe(2);
    expect(f(R({ kind: 'allowed', column: 'status', values: ['open'] }))).toBe(1);
    expect(f(R({ kind: 'pattern', column: 'customer_id', pattern: 'C[0-9]' }))).toBe(0);
    expect(f(R({ kind: 'relationship', column: 'customer_id', relatedFile: 'customers.csv', relatedColumn: 'customer_id' }))).toBe(1);
  });
  test('rules that cannot run say why and are left out of the score', () => {
    const results = [
      evaluate(R({ kind: 'not_null', column: 'status', weight: 3, critical: true }), t, rel), // 3/4 pass
      evaluate(R({ kind: 'unique', column: 'nope' }), t, rel),
      evaluate(R({ kind: 'pattern', column: 'id', pattern: '(' }), t, rel),
    ];
    expect(results[1].reason).toMatch(/no column nope/);
    expect(results[2].reason).toMatch(/not a valid regular expression/);
    const s = score(results);
    expect(s).toMatchObject({ evaluated: 1, total: 3, evaluatedWeight: 3, totalWeight: 5 });
    expect(s.score).toBeCloseTo(75);
    expect(s.criticalFailures).toHaveLength(1);
    expect(score([]).score).toBeNull();
  });
  test('weighted: 100 x sum(w x pass) / sum(w)', () => {
    const s = score([evaluate(R({ kind: 'not_null', column: 'id', weight: 1 }), t, rel), evaluate(R({ kind: 'unique', column: 'id', weight: 3 }), t, rel)]);
    expect(s.score).toBeCloseTo((100 * (1 * 1 + 3 * 0.5)) / 4);
  });
  test('rules file round-trips; bad input is refused or cleaned', () => {
    const list = [R({ kind: 'range', column: 'amount', min: 0, weight: 2, critical: true })];
    expect(parseRules(rulesToJson(list))).toEqual([{ ...list[0], id: 'r1', max: undefined, values: undefined, pattern: undefined, relatedFile: undefined, relatedColumn: undefined }]);
    expect(() => parseRules('{"rules":[{"kind":"drop_table","column":"a"}]}')).toThrow(/known kind/);
    expect(() => parseRules('"x"')).toThrow();
    expect(parseRules('[{"kind":"unique","column":"a","weight":-4,"__proto__":{"x":1}}]')[0].weight).toBe(1);
  });
  test('failing rows download has every failing row with its number', () => {
    const out = failedRowsCsv(R({ kind: 'range', column: 'amount', min: 0, max: 100 }), t, rel);
    expect(out).toBe('data_row,id,status,amount,customer_id\r\n2,2,open,-5,C2\r\n4,4,,500,\r\n');
  });
  test('suggestions: unique never-empty id columns and same-named keys, never values', () => {
    const r = analyze(T(EXAMPLE, 'orders.csv'), O, undefined, 0, { related: [T(RELATED, 'customers.csv')] });
    const s = suggestRules(r.profiles, r.relations);
    expect(s.map((x) => `${x.kind}:${x.column}`)).toEqual(['relationship:customer_id']); // order_id has duplicates
    expect(suggestRules([{ name: 'id', kind: 'integer', rows: 3, nulls: 0, distinct: 3 }], []).map((x) => x.kind)).toEqual(['not_null', 'unique']);
  });
});

describe('generated checks', () => {
  const rs: Rule[] = [
    { id: 'a', kind: 'not_null', column: 'order_id', weight: 1, critical: true },
    { id: 'b', kind: 'unique', column: 'order_id', weight: 1, critical: true },
    { id: 'c', kind: 'range', column: 'amount', min: 0, max: 10000, weight: 1, critical: false },
    { id: 'd', kind: 'allowed', column: 'status', values: ['shipped', "o'neil"], weight: 1, critical: false },
    { id: 'e', kind: 'pattern', column: 'customer_email', pattern: '[^@]+@[^@]+', weight: 1, critical: false },
    { id: 'f', kind: 'relationship', column: 'customer_id', relatedFile: 'customers.csv', relatedColumn: 'customer_id', weight: 1, critical: false },
  ];
  test('SQL: names through sqlName, literals escaped, unsafe names skipped and not printed', () => {
    const out = sql(rs, 'orders');
    expect(out).toContain('SELECT * FROM orders WHERE amount < 0 OR amount > 10000;');
    expect(out).toContain("NOT IN ('shipped', 'o''neil')");
    expect(out).toContain('NOT EXISTS (SELECT 1 FROM customers r WHERE r.customer_id = t.customer_id)');
    const bad = sql([{ ...rs[0], column: 'x; DROP TABLE y --' }], 'orders');
    expect(bad).not.toContain('DROP');
    expect(sql(rs, 'a"b')).toMatch(/^-- The table name/);
  });
  test('pandas, PySpark, dbt: names as string literals; dbt uses arguments', () => {
    expect(pandas(rs, 'orders.csv')).toContain('df[df["amount"].notna() & ~((pd.to_numeric(df["amount"], errors="coerce") >= 0) & (pd.to_numeric(df["amount"], errors="coerce") <= 10000))]');
    expect(pyspark(rs, 'orders.csv')).toContain('F.col("`customer_id`")');
    const y = dbt(rs, 'orders.csv');
    expect(y).toContain("          - relationships:\n              arguments:\n                to: ref('customers')");
    expect(y.replace('- relationships', '')).toMatch(/- accepted_values:\n {14}arguments:\n {16}values: \["shipped", "o'neil"\]/);
    expect(pandas([{ ...rs[0], column: 'a"]\nimport os' }], 'x.csv')).toContain('df["a\\"]\\nimport os"]');
  });
});
