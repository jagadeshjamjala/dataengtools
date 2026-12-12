import { describe, expect, it } from 'vitest';
import { catalog } from '../src/tools/error-translator/catalog';
import { toMarkdown, translate } from '../src/tools/error-translator/logic/translate';

describe('catalog', () => {
  it('has about 40 errors with unique ids, https doc links and real content', () => {
    expect(catalog.length).toBeGreaterThanOrEqual(40);
    expect(new Set(catalog.map((e) => e.id)).size).toBe(catalog.length);
    for (const e of catalog) {
      expect(e.docs, e.id).toMatch(/^https:\/\/[a-z.]+\.(?:org|com)\//);
      expect(e.causes.length, e.id).toBeGreaterThan(0);
      for (const c of e.causes) expect(c.confirm, e.id).not.toBe('');
      expect(e.steps.length, e.id).toBeGreaterThan(0);
      expect(e.fix, e.id).not.toBe('');
    }
  });
  it.each(catalog.map((e) => [e.id, e] as const))('%s: its example is recognized, and it ranks first', (_, e) => {
    const r = translate(e.example);
    expect(r.matches[0]?.entry.id).toBe(e.id);
    if (e.generic) expect(r.hints).not.toBeNull();
    else expect(r.hints).toBeNull();
  });
});

describe('translate', () => {
  it('pulls the names out of the message', () => {
    const r = translate('ERROR:  null value in column "email" of relation "customers" violates not-null constraint');
    expect(r.matches[0].details).toEqual([['column', 'email'], ['table', 'customers']]);
    expect(r.matches[0].line).toBe('ERROR:  null value in column "email" of relation "customers" violates not-null constraint');
  });
  it('ranks the specific error above the wrapper that reports it', () => {
    const log = 'ERROR - duplicate key value violates unique constraint "orders_pkey"\nINFO - Task exited with return code 1';
    expect(translate(log).matches.map((m) => m.entry.id)).toEqual(['postgres-unique-violation', 'airflow-return-code-1']);
    expect(translate(log).hints).toBeNull();
  });
  it('an Airflow variable KeyError ranks above the plain Python KeyError', () => {
    expect(translate("KeyError: 'Variable start_date does not exist'").matches.map((m) => m.entry.id)).toEqual(['airflow-variable-missing', 'python-key-error']);
  });
  it('an unknown error is "not recognized", with the system and the error line to search for', () => {
    const r = translate('Traceback (most recent call last):\n  File "x.py", line 1\nsnowflake.connector.errors.ProgrammingError: 002003 (42S02): something new happened');
    expect(r.matches).toEqual([]);
    expect(r.hints).toEqual({ systems: ['snowflake', 'python'], errorLine: 'snowflake.connector.errors.ProgrammingError: 002003 (42S02): something new happened' });
    expect(translate('all good').hints).toEqual({ systems: [], errorLine: null });
  });
  it('copies the explanation, never the pasted log', () => {
    const md = toMarkdown(translate('ERROR:  relation "secret_payroll" does not exist'));
    expect(md).toContain('## Relation does not exist');
    expect(md).not.toContain('secret_payroll');
  });
  it('hostile input stays fast (no slow regex backtracking)', () => {
    const t0 = performance.now();
    for (const e of catalog) translate(e.example.slice(0, 40).replace(/\n/g, ' ').repeat(5_000));
    translate('a'.repeat(200_000));
    translate(' '.repeat(200_000) + 'x');
    expect(performance.now() - t0).toBeLessThan(3000);
  });
});
