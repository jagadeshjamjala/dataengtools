import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { expectFindingsFile } from './helpers/findings';
import { CUSTOMERS_CSV, ORDERS_CSV } from '../src/tools/data-masking/fixtures/example';
import { configJson, findingsFile, reportMarkdown, toCsv, toJson } from '../src/tools/data-masking/logic/export';
import { base32, keyed, randomSecret, type Keyed } from '../src/tools/data-masking/logic/keyed';
import { loadForMasking } from '../src/tools/data-masking/logic/load';
import { mask, type Config, type Preserve } from '../src/tools/data-masking/logic/mask';
import { PROFILES, type Method } from '../src/tools/data-masking/logic/methods';
import { columnInfo, conflicts, suggest } from '../src/tools/data-masking/logic/plan';
import { pythonScript } from '../src/tools/data-masking/logic/python';
import { verify } from '../src/tools/data-masking/logic/verify';
import type { Table } from '../src/tools/mismatch/logic/types';

const files = () => [loadForMasking(CUSTOMERS_CSV, 'customers.csv'), loadForMasking(ORDERS_CSV, 'orders.csv')];
const tables = () => files().map((f) => f.table);
const col = (t: Table, c: string) => t.data[t.columns.indexOf(c)];
const run = async (cfg: Config, secret = 's3cret', ts = tables()) => mask(ts, cfg, await keyed(secret));
const table = (name: string, cols: Record<string, (string | null)[]>): Table => ({ name, columns: Object.keys(cols), data: Object.values(cols), rows: Object.values(cols)[0].length });
const only = (t: Table[], f: number, c: string, method: Method, extra = {}): Config => {
  const cfg = suggest(t, columnInfo(t), 'debugging', []);
  for (const fl of cfg.files) for (const k of Object.keys(fl.columns)) fl.columns[k] = { ...fl.columns[k], method: 'keep' };
  cfg.files[f].columns[c] = { ...cfg.files[f].columns[c], method, ...extra };
  return cfg;
};

describe('relationships and mapping domains', () => {
  test("the spec's example: the same customer gets the same token in both files", async () => {
    const t = [table('customers', { id: ['C101', 'C102'], name: ['John', 'Mary'] }), table('orders', { order: ['O1', 'O2', 'O3'], customer_id: ['C101', 'C101', 'C102'] })];
    const cfg = suggest(t, columnInfo(t), 'debugging');
    expect(cfg.relationships).toEqual([{ child: { file: 1, column: 'customer_id' }, parent: { file: 0, column: 'id' } }]);
    const m = await run(cfg, 'k', t);
    const ids = col(m.tables[0], 'id'), refs = col(m.tables[1], 'customer_id');
    expect(refs).toEqual([ids[0], ids[0], ids[1]]);
    expect(ids[0]).not.toBe(ids[1]);
    expect(ids[0]).toMatch(/^TOKEN_[0-9A-Z]{6}$/);
  });

  test('the example: one orphan and six joined rows before and after; keys stay unique', async () => {
    const t = tables();
    const cfg = suggest(t, columnInfo(t), 'debugging');
    expect(conflicts(cfg, columnInfo(t), t)).toEqual([]);
    const m = await run(cfg);
    const checks = verify(t, m.tables, cfg);
    const file = findingsFile(cfg, checks);
    expect(file).not.toMatch(/John Avery|example\.org|555-010|Springfield|1984-03-14/);
    expect(expectFindingsFile(file, 'data-masking').length).toBe(checks.filter((c) => c.status !== 'preserved').length);
    const fk = checks.filter((c) => c.where.startsWith('orders.csv.customer_id →'));
    expect(fk.map((c) => [c.check, c.status, c.detail])).toEqual([
      ['foreign keys', 'preserved', '1 orphan before, 1 after.'],
      ['join counts', 'preserved', '6 joined rows before, 6 after.'],
    ]);
    expect(checks.filter((c) => c.status === 'failed')).toEqual([]);
    expect(checks.find((c) => c.check === 'keys' && c.where === 'customers.csv.customer_id')!.status).toBe('preserved');
  });

  test('same secret, same output; another secret, other output', async () => {
    const t = tables();
    const cfg = suggest(t, columnInfo(t), 'demo');
    const a = (await run(cfg, 'one')).tables.map(toCsv), b = (await run(cfg, 'one')).tables.map(toCsv), c = (await run(cfg, 'two')).tables.map(toCsv);
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
    expect(randomSecret()).toMatch(/^[\w-]{43}$/);
    expect(randomSecret()).not.toBe(randomSecret());
  });

  test('token collisions: the domain gets longer tokens until every original has its own', async () => {
    // A fake key whose digests agree on the first 40 bits for every value.
    const fake: Keyed = async (_p, _d, v) => { const b = new Uint8Array(32); b[10] = v.charCodeAt(v.length - 1); return b; };
    const t = [table('t', { id: ['a1', 'a2', 'a3'] })];
    const m = await mask(t, only(t, 0, 'id', 'token'), fake);
    const out = col(m.tables[0], 'id');
    expect(new Set(out).size).toBe(3);
    expect(out[0]!.length).toBe('TOKEN_'.length + 18);
    expect(base32(new Uint8Array(32).fill(255), 4)).toBe('ZZZZ');
  });
});

describe('methods', () => {
  const t = () => [table('t', { v: ['97450', '-12.5', null, '', 'n/a', '97450'], d: ['2026-01-15', '2026-01-31 10:00:00', null, '', 'soon', '2026-01-15'], s: ['John Smith', 'Mary', null, '', '123-45-6789', 'John Smith'] })];
  const out = async (c: string, method: Method, extra = {}) => col((await run(only(t(), 0, c, method, extra), 'k', t())).tables[0], c);
  test('NULL and empty stay as they are; equal inputs give equal outputs where the method maps values', async () => {
    for (const [c, m] of [['s', 'redact'], ['s', 'partial'], ['s', 'synthetic'], ['s', 'token'], ['s', 'hmac'], ['s', 'email'], ['v', 'bucket'], ['v', 'perturb'], ['d', 'shift'], ['d', 'generalize'], ['s', 'shuffle']] as [string, Method][]) {
      const o = await out(c, m);
      expect([o[2], o[3]], m).toEqual([null, '']);
      if (m !== 'shuffle') expect(o[0], m).toBe(o[5]);
    }
  });
  test('each method, by example', async () => {
    expect(await out('s', 'redact')).toEqual(['REDACTED', 'REDACTED', null, '', 'REDACTED', 'REDACTED']);
    expect((await out('s', 'partial'))[4]).toBe('*******6789');
    expect((await out('s', 'synthetic'))[0]).toMatch(/^[A-Z][a-z]+ [A-Z][a-z]+$/);
    expect((await out('s', 'synthetic'))[1]).toMatch(/^[A-Z][a-z]+$/);
    expect((await out('s', 'hmac'))[0]).toMatch(/^[0-9a-f]{64}$/);
    expect(await out('s', 'email')).toEqual(['user001@example.com', 'user002@example.com', null, '', 'user003@example.com', 'user001@example.com']);
    expect(await out('v', 'bucket')).toEqual(['90000–100000', '-10000–0', null, '', 'REDACTED', '90000–100000']);
    expect((await out('v', 'bucket', { width: 1000 }))[0]).toBe('97000–98000');
    const p = await out('v', 'perturb');
    expect(Math.abs(Number(p[0]) / 97450 - 1)).toBeLessThanOrEqual(0.05);
    expect(p[0]).toMatch(/^\d+$/);
    expect(p[1]).toMatch(/^-\d+\.\d$/);
    const s = await out('d', 'shift', { days: 10 });
    const delta = (Date.parse(s[0]!) - Date.parse('2026-01-15')) / 86400000;
    expect(Math.abs(delta)).toBeGreaterThanOrEqual(1);
    expect(Math.abs(delta)).toBeLessThanOrEqual(10);
    expect(s[1]).toBe(`${new Date(Date.parse('2026-01-31') + delta * 86400000).toISOString().slice(0, 10)} 10:00:00`);
    expect(s[4]).toBe('REDACTED');
    expect(await out('d', 'generalize')).toEqual(['2026-01', '2026-01', null, '', 'REDACTED', '2026-01']);
    expect([...(await out('s', 'shuffle'))].sort()).toEqual([...t()[0].data[2]].sort());
    expect(await out('s', 'null')).toEqual([null, null, null, null, null, null]);
    const m = await run(only(t(), 0, 's', 'drop'), 'k', t());
    expect(m.tables[0].columns).toEqual(['v', 'd']);
    expect(m.notes).toEqual([]);
    expect((await run(only(t(), 0, 'v', 'bucket'), 'k', t())).notes).toEqual(['t.v: 1 value not in the expected format, redacted.']);
  });
});

describe('constraints checked before masking', () => {
  const t = tables();
  const info = columnInfo(t);
  const cfg = (p: Preserve[], f: (c: Config) => void) => { const c = suggest(t, info, 'debugging', p); f(c); return c; };
  test('keys, foreign keys, intervals, types', () => {
    expect(conflicts(cfg(['keys'], (c) => { c.files[0].columns.customer_id.method = 'redact'; }), info, t).map((x) => x.where)).toContain('customers.csv.customer_id');
    const fk = conflicts(cfg(['foreign keys', 'join counts'], (c) => { c.files[1].columns.customer_id.domain = 'other'; }), info, t);
    expect(fk.map((x) => x.preserve)).toEqual(['foreign keys', 'join counts']);
    const iv = conflicts(cfg(['intervals'], (c) => { c.files[1].columns.order_date.method = 'shift'; }), info, t);
    expect(iv.map((x) => x.where)).toContain('orders.csv.order_date, ship_date');
    expect(conflicts(cfg(['intervals'], (c) => { c.files[1].columns.order_date.method = 'shift'; c.files[1].columns.ship_date.method = 'shift'; }), info, t).map((x) => x.where)).not.toContain('orders.csv.order_date, ship_date');
    expect(conflicts(cfg([], (c) => { c.files[1].columns.status.method = 'shift'; }), info, t)[0].why).toMatch(/would be redacted/);
    expect(conflicts(cfg(['types'], (c) => { c.files[1].columns.amount.method = 'bucket'; }), info, t).map((x) => x.where)).toContain('orders.csv.amount');
  });
  test('every profile suggests a configuration with no conflicts for the default preservations', () => {
    for (const p of PROFILES) expect(conflicts(suggest(t, info, p.id), info, t), p.id).toEqual([]);
  });
});

describe('verification', () => {
  test('a broken relationship fails when asked to be kept, and is "changed" otherwise', async () => {
    const t = tables();
    const c = suggest(t, columnInfo(t), 'debugging');
    c.files[1].columns.customer_id.domain = 'elsewhere';
    const m = await run(c);
    expect(verify(t, m.tables, c).find((x) => x.check === 'foreign keys')).toMatchObject({ status: 'failed', detail: '1 orphan before, 7 after.' });
    c.preserve = [];
    expect(verify(t, m.tables, c).find((x) => x.check === 'foreign keys')!.status).toBe('changed');
  });
  test('residual sensitivity: an original value left in another column fails; a kept sensitive column is flagged', async () => {
    const t = [table('t', { email: ['ana@example.org', 'bo@example.org'], note: ['write to ana@example.org', 'ana@example.org'] })];
    const c = only(t, 0, 'email', 'email');
    const v = verify(t, (await run(c, 'k', t)).tables, c);
    expect(v.find((x) => x.check === 'residual' && x.where === 't.email')).toMatchObject({ status: 'failed', detail: '1 masked cell still hold an original value of this column.' });
    expect(v.find((x) => x.check === 'residual' && x.where === 't.note')).toMatchObject({ status: 'changed', detail: expect.stringMatching(/looks like email/) });
    const k = [table('t', { contact: ['ana@example.org', 'bo@example.org'] })];
    const kc = only(k, 0, 'contact', 'keep');
    expect(verify(k, k, kc).find((x) => x.check === 'residual')).toMatchObject({ status: 'changed' });
  });
  test('malformed rows that were skipped fail the row count', async () => {
    const f = loadForMasking('a,b\n1,2\n3\n4,5\n', 'x.csv');
    expect(f.malformed).toBe(1);
    const c = only([f.table], 0, 'a', 'keep');
    expect(verify([f.table], [f.table], c, [1])[0]).toMatchObject({ check: 'rows', status: 'failed' });
  });
});

describe('exports never leak originals or the secret', () => {
  test('report and configuration hold no original value and no secret', async () => {
    const t = tables();
    const c = suggest(t, columnInfo(t), 'debugging');
    const m = await run(c, 'super-secret-value');
    const text = reportMarkdown(c, verify(t, m.tables, c), m.notes) + configJson(c) + pythonScript(c, files().map((f) => f.format));
    expect(text).not.toContain('super-secret-value');
    const originals = new Set(t.flatMap((x) => x.data.flat()).filter((v): v is string => !!v && v.length >= 4 && !/^\d{4}-\d{2}/.test(v) && !/^\d+(\.\d+)?$/.test(v)));
    const masked = c.files.map((f, i) => Object.entries(f.columns).filter(([, r]) => r.method !== 'keep').map(([k]) => col(t[i], k))).flat(2);
    for (const v of originals) if (masked.includes(v)) expect(text, v).not.toContain(v);
  });
  test('masked CSV and JSON', async () => {
    const t = [table('t', { id: ['1', '2'], s: ['a,b', null], q: ['', ' x'] })];
    expect(toCsv(t[0])).toBe('id,s,q\n1,"a,b",""\n2,," x"\n');
    expect(toJson(t[0])).toBe('[\n{"id":1,"s":"a,b","q":""},\n{"id":2,"s":null,"q":" x"}\n]\n');
  });
});

// The generated Python script, run on the example, writes the same files as the browser. Needs Python 3.8+;
// skipped where it isn't installed.
const python = (process.env.MASK_PY ? [process.env.MASK_PY] : ['python3']).find((p) => { try { return Number(execFileSync(p, ['-c', 'import sys; print(sys.version_info >= (3, 8))']).toString().trim() === 'True'); } catch { return false; } });
describe.skipIf(!python)('reproducible Python', () => {
  test('same masked files as the browser for every method, CSV and JSON', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mask-'));
    const json = JSON.stringify(ORDERS_CSV.trim().split('\n').slice(1).map((l) => { const v = l.split(','); return { order_id: v[0], customer_id: v[1] || null, amount: Number(v[4]), status: v[6] }; }));
    writeFileSync(join(dir, 'customers.csv'), CUSTOMERS_CSV);
    writeFileSync(join(dir, 'orders.csv'), ORDERS_CSV);
    writeFileSync(join(dir, 'orders.json'), json);
    const fs = [loadForMasking(CUSTOMERS_CSV, 'customers.csv'), loadForMasking(ORDERS_CSV, 'orders.csv'), loadForMasking(json, 'orders.json')];
    const t = fs.map((f) => f.table);
    const c = suggest(t, columnInfo(t), 'debugging');
    // Every method somewhere.
    Object.assign(c.files[0].columns.full_name, { method: 'synthetic' });
    Object.assign(c.files[0].columns.city, { method: 'synthetic', category: 'address' });
    Object.assign(c.files[0].columns.notes, { method: 'shuffle' });
    Object.assign(c.files[0].columns.birth_date, { method: 'shift', days: 400 });
    Object.assign(c.files[0].columns.signup_date, { method: 'generalize' });
    Object.assign(c.files[0].columns.phone, { method: 'hmac' });
    Object.assign(c.files[1].columns.amount, { method: 'perturb', pct: 20 });
    Object.assign(c.files[1].columns.card_number, { method: 'null' });
    Object.assign(c.files[1].columns.status, { method: 'drop' });
    Object.assign(c.files[1].columns.ship_date, { method: 'redact' });
    Object.assign(c.files[2].columns.amount, { method: 'bucket', width: 50 });
    const m = await mask(t, c, await keyed('py-secret'));
    writeFileSync(join(dir, 'mask.py'), pythonScript(c, fs.map((f) => f.format)));
    execFileSync(python!, [join(dir, 'mask.py'), join(dir, 'customers.csv'), join(dir, 'orders.csv'), join(dir, 'orders.json')], { env: { ...process.env, MASK_SECRET: 'py-secret' }, stdio: 'pipe' });
    expect(readFileSync(join(dir, 'masked_customers.csv'), 'utf8')).toBe(toCsv(m.tables[0]));
    expect(readFileSync(join(dir, 'masked_orders.csv'), 'utf8')).toBe(toCsv(m.tables[1]));
    expect(readFileSync(join(dir, 'masked_orders.json'), 'utf8')).toBe(toJson(m.tables[2]));
  }, 30000);
});
