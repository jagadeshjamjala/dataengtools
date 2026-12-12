import { describe, expect, it } from 'vitest';
import { analyze, toMarkdown } from '../src/tools/migration-landmines/logic/analyze';
import { tokenize } from '../src/tools/migration-landmines/logic/tokenize';
import { readColumns } from '../src/tools/migration-landmines/logic/ddl';
import { allRules, TARGETS } from '../src/tools/migration-landmines/rules';
import { isSame, type Target } from '../src/tools/migration-landmines/rules/types';
import { examples } from '../src/tools/migration-landmines/fixtures/examples';

type Case = { fires: string; quiet: string; ddl?: string };
const cases: Record<string, Case> = {
  TD01: { fires: 'SELECT 7/2 FROM t', quiet: 'SELECT 7/2.0 FROM t' },
  TD02: { fires: 'SELECT CAST(1.6 AS INTEGER)', quiet: 'SELECT CAST(16 AS INTEGER)' },
  TD03: { fires: 'SELECT SUM(x) OVER (PARTITION BY a ORDER BY d) FROM t', quiet: 'SELECT SUM(x) OVER (PARTITION BY a ORDER BY d ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) FROM t' },
  TD04: { fires: 'CREATE SET TABLE t (a INTEGER)', quiet: 'CREATE MULTISET TABLE t (a INTEGER)' },
  TD05: { ddl: 'CREATE MULTISET TABLE c (name VARCHAR(20) NOT CASESPECIFIC)', fires: "SELECT * FROM c WHERE name = 'ALICE'", quiet: "SELECT * FROM c WHERE UPPER(name) = 'ALICE'" },
  TD06: { ddl: 'CREATE MULTISET TABLE c (code CHAR(10))', fires: "SELECT * FROM c WHERE code = 'A1'", quiet: "SELECT * FROM c WHERE RTRIM(code) = 'A1'" },
  TD07: { fires: 'SELECT a FROM t UNION SELECT b FROM u', quiet: 'SELECT a FROM t' },
  TD08: { fires: 'SELECT * FROM t SAMPLE 100', quiet: 'SELECT sample FROM t' },
  TD09: { fires: 'SELECT * FROM t QUALIFY ROW_NUMBER() OVER (PARTITION BY a ORDER BY d) = 1', quiet: 'SELECT * FROM t QUALIFY ROW_NUMBER() OVER (PARTITION BY a ORDER BY d NULLS FIRST) = 1' },
  TD10: { fires: 'CREATE MULTISET TABLE t (id INTEGER NOT NULL) UNIQUE PRIMARY INDEX (id)', quiet: 'CREATE MULTISET TABLE t (id INTEGER NOT NULL) PRIMARY INDEX (id)' },
  MS01: { fires: 'SELECT 7/2', quiet: 'SELECT 7.0/2' },
  MS02: { fires: 'SELECT CONVERT(INT, 1.6)', quiet: 'SELECT CONVERT(INT, 16)' },
  MS03: { ddl: 'CREATE TABLE c (name VARCHAR(20) COLLATE SQL_Latin1_General_CP1_CI_AS)', fires: "SELECT * FROM c WHERE name = 'ALICE'", quiet: "SELECT * FROM c WHERE UPPER(name) = 'ALICE'" },
  MS04: { ddl: 'CREATE TABLE c (code CHAR(10))', fires: "SELECT * FROM c WHERE code = 'A1'", quiet: "SELECT * FROM c WHERE RTRIM(code) = 'A1'" },
  MS05: { fires: 'ALTER TABLE t ADD CONSTRAINT pk PRIMARY KEY (id)', quiet: 'CREATE TABLE t (id INT NOT NULL)' },
  MS06: { fires: 'SELECT TOP 1 * FROM t ORDER BY d', quiet: 'SELECT TOP 1 * FROM t ORDER BY d DESC' },
  MS07: { fires: 'SELECT LEN(name) FROM t', quiet: 'SELECT LEN(RTRIM(name)) FROM t' },
  MS08: { fires: 'SELECT CONCAT(first_name, last_name) FROM t', quiet: "SELECT CONCAT('a', 'b')" },
  MS09: { fires: 'SELECT DATEDIFF(week, a, b) FROM t', quiet: 'SELECT DATEDIFF(day, a, b) FROM t' },
  MS10: { fires: 'SELECT DATEPART(weekday, d) FROM t', quiet: 'SELECT DATEPART(month, d) FROM t' },
};

const run = (id: string, target: Target, sql: string, ddl = '') => {
  const rule = allRules.find((r) => r.id === id)!;
  return analyze(rule.source, target, sql, ddl, [rule]);
};
const DOCS = /^https:\/\/(docs\.snowflake\.com|docs\.teradata\.com|learn\.microsoft\.com|docs\.databricks\.com|docs\.cloud\.google\.com)\//;
const asComment = (s: string) => s.split('\n').map((l) => '-- ' + l).join('\n') + '\n/* ' + s.replace(/\*\//g, '') + ' */';
const asString = (s: string) => `SELECT '${s.replace(/'/g, "''")}' AS x`;

describe('every rule', () => {
  it('has test cases', () => expect(Object.keys(cases).sort()).toEqual(allRules.map((r) => r.id).sort()));

  for (const rule of allRules) {
    const c = cases[rule.id];
    it(`${rule.id} has source docs`, () => {
      expect(rule.sourceDocs.length).toBeGreaterThan(0);
      rule.sourceDocs.forEach((d) => expect(d).toMatch(DOCS));
    });
    for (const target of TARGETS) {
      const s = rule.targets[target];
      if (!s) continue;
      describe(`${rule.id} → ${target}`, () => {
        it('has target docs', () => {
          expect(s.docs.length).toBeGreaterThan(0);
          s.docs.forEach((d) => expect(d).toMatch(DOCS));
        });
        if (isSame(s)) {
          it('is not a landmine: never reported, listed as such', () => {
            const r = analyze(rule.source, target, c.fires, c.ddl);
            expect(r.findings.some((f) => f.rule.id === rule.id)).toBe(false);
            expect(r.same.map((x) => x.rule.id)).toContain(rule.id);
          });
          return;
        }
        it('example shows a difference', () => expect(s.result).not.toBe((s.example ?? rule.example).source));
        it('fires, naming the target', () => {
          const hits = run(rule.id, target, c.fires, c.ddl).findings.filter((f) => !f.grouped);
          expect(hits.length).toBeGreaterThan(0);
          hits.forEach((h) => expect(h.why).not.toContain('{target}'));
        });
        it('must not fire', () => expect(run(rule.id, target, c.quiet, c.ddl).findings.filter((f) => !f.grouped)).toEqual([]));
        it('never fires inside a comment', () => expect(run(rule.id, target, asComment(c.fires), c.ddl && asComment(c.ddl)).findings).toEqual([]));
        it('never fires inside a string', () => expect(run(rule.id, target, asString(c.fires), c.ddl && asString(c.ddl)).findings).toEqual([]));
      });
    }
  }
});

describe('brief acceptance query', () => {
  const sql = `SEL store_id,
    7/2 AS half_week,
    SUM(sales) OVER (PARTITION BY store_id ORDER BY sale_dt) AS total
FROM sales  -- don't flag 9/4 in here
QUALIFY ROW_NUMBER() OVER (PARTITION BY store_id ORDER BY returned_dt) = 1;`;
  const specific = analyze('teradata', 'snowflake', sql).findings.filter((f) => !f.grouped);

  it('reports TD01, TD03 and TD09 on the right lines', () => {
    expect(specific.map((f) => `${f.rule.id}@${f.line}`)).toEqual(['TD01@2', 'TD03@3', 'TD09@5']);
    expect(specific[0].confidence).toBe('certain');
  });
  it('Databricks: TD01 only (TD03 unverified there, NULLs sort first there too)', () => {
    const r = analyze('teradata', 'databricks', sql);
    expect(r.findings.filter((f) => !f.grouped).map((f) => `${f.rule.id}@${f.line}`)).toEqual(['TD01@2']);
    expect(r.findings[0].side.behavior).toContain('DOUBLE');
    expect(r.same.map((x) => x.rule.id)).toContain('TD09');
  });
  it('BigQuery: TD01 and TD03 (NULLs sort first there too)', () => {
    const r = analyze('teradata', 'bigquery', sql);
    expect(r.findings.filter((f) => !f.grouped).map((f) => `${f.rule.id}@${f.line}`)).toEqual(['TD01@2', 'TD03@3']);
    expect(r.findings[1].why).toContain('running total in BigQuery');
    expect(r.same.map((x) => x.rule.id)).toContain('TD09');
  });
  it('Markdown names the target and uses its behavior', () => {
    const md = toMarkdown('teradata', 'databricks', analyze('teradata', 'databricks', sql));
    expect(md).toContain('Teradata → Databricks');
    expect(md).toContain('Databricks: Integer / integer returns a DOUBLE.');
    expect(md).not.toContain('SEL');
  });
});

describe('confidence', () => {
  it('qty/days: check without DDL, certain with INTEGER DDL, silent with DECIMAL', () => {
    const sql = 'SELECT qty/days FROM t';
    expect(analyze('teradata', 'snowflake', sql).findings[0].confidence).toBe('check');
    expect(analyze('teradata', 'snowflake', sql, 'CREATE MULTISET TABLE t (qty INTEGER, days INTEGER)').findings[0].confidence).toBe('certain');
    expect(analyze('teradata', 'snowflake', sql, 'CREATE MULTISET TABLE t (qty DECIMAL(10,2), days INTEGER)').findings).toEqual([]);
  });
  it('TD04 without SET/MULTISET is check', () => {
    expect(analyze('teradata', 'snowflake', 'CREATE TABLE t (a INTEGER)').findings.find((f) => f.rule.id === 'TD04')?.confidence).toBe('check');
  });
  it('noisy rules collapse into one grouped finding ranked last', () => {
    const r = analyze('teradata', 'snowflake', 'SELECT 7/2 FROM t WHERE a = b AND c = d ORDER BY x');
    const td05 = r.findings.filter((f) => f.rule.id === 'TD05');
    expect(td05).toHaveLength(1);
    expect(td05[0].grouped).toBe(true);
    expect(r.findings[0].rule.id).toBe('TD01');
    expect(r.findings.at(-1)!.grouped).toBe(true);
  });
  it('unverified rules do not ship', () => {
    expect(analyze('teradata', 'snowflake', 'SELECT a FROM t UNION SELECT b FROM u').findings.some((f) => f.rule.id === 'TD07')).toBe(false);
  });
});

describe('robustness', () => {
  it('2,000 lines analyze in under 1 second', () => {
    const big = Array.from({ length: 2000 / 10 }, () => examples.teradata.sql).join('\n');
    expect(big.split('\n').length).toBeGreaterThanOrEqual(2000);
    const t0 = performance.now();
    analyze('teradata', 'snowflake', big, examples.teradata.ddl);
    analyze('sqlserver', 'snowflake', big, examples.sqlserver.ddl);
    expect(performance.now() - t0).toBeLessThan(1000);
  });

  it('malformed SQL gives partial results, never a crash', () => {
    for (const src of ['teradata', 'sqlserver'] as const) {
      const sql = examples[src].sql;
      for (let i = 0; i <= sql.length; i += 3) {
        const r = analyze(src, 'snowflake', sql.slice(0, i), examples[src].ddl.slice(0, i));
        expect(r.errors).toEqual([]);
      }
    }
    for (const bad of ["SELECT (((7/2", "SELECT 'unterminated", 'SELECT 7/2 /* open', ')))', 'CAST(', 'OVER (', 'ORDER BY', 'CREATE TABLE (']) {
      expect(() => analyze('teradata', 'snowflake', bad)).not.toThrow();
    }
    expect(analyze('teradata', 'snowflake', "SELECT 7/2, 'oops").findings[0].rule.id).toBe('TD01');
  });

  it('the examples trigger findings', () => {
    expect(analyze('teradata', 'snowflake', examples.teradata.sql, examples.teradata.ddl).findings.length).toBeGreaterThan(4);
    expect(analyze('sqlserver', 'snowflake', examples.sqlserver.sql, examples.sqlserver.ddl).findings.length).toBeGreaterThan(4);
  });
});

describe('tokenizer and DDL', () => {
  it('tracks lines through multi-line strings and comments', () => {
    const t = tokenize("SELECT 'a\nb' /* x\ny */ , N'z' FROM [my table]\n-- c\nx");
    expect(t.map((x) => [x.t, x.v, x.line])).toEqual([
      ['word', 'SELECT', 1], ['str', 'a\nb', 1], ['op', ',', 3], ['str', 'z', 3], ['word', 'FROM', 3], ['ident', 'my table', 3], ['word', 'x', 5],
    ]);
  });
  it('matches parentheses', () => {
    const t = tokenize('(a (b) c)');
    expect(t[0].m).toBe(6);
    expect(t[2].m).toBe(4);
  });
  it('reads column kinds', () => {
    const c = readColumns(tokenize('CREATE TABLE t (a DECIMAL(10,0), b DECIMAL(10,2), c CHAR(3) NOT CASESPECIFIC, d VARCHAR(9) CASESPECIFIC NOT NULL)'));
    expect(c.get('A')![0].kind).toBe('int');
    expect(c.get('B')![0].kind).toBe('dec');
    expect(c.get('C')![0]).toMatchObject({ kind: 'str', fixedChar: true, caseInsensitive: true });
    expect(c.get('D')![0]).toMatchObject({ caseInsensitive: false, notNull: true });
  });
});
