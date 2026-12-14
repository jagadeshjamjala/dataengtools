import { describe, expect, it } from 'vitest';
import { expectFindingsFile } from './helpers/findings';
import { autopsy, DEFAULT_OPTIONS, type Options } from '../src/tools/csv-autopsy/logic/analyze';
import { readerCode } from '../src/tools/csv-autopsy/logic/readers';
import { repair, uniqueNames, type RepairOptions } from '../src/tools/csv-autopsy/logic/repair';
import { toJson, toMarkdown } from '../src/tools/csv-autopsy/logic/report';
import { RULES } from '../src/tools/csv-autopsy/logic/rules';
import { scan } from '../src/tools/csv-autopsy/logic/scan';
import { visible } from '../src/tools/csv-autopsy/logic/values';
import { EXAMPLE } from '../src/tools/csv-autopsy/fixtures/example';

const enc = (s: string) => new TextEncoder().encode(s);
const run = (s: string | Uint8Array, o: Partial<Options> = {}) => autopsy(typeof s === 'string' ? enc(s) : s, { ...DEFAULT_OPTIONS, ...o });
const ids = (s: string | Uint8Array, o: Partial<Options> = {}) => run(s, o).report.findings.map((f) => f.rule);
const find = (s: string | Uint8Array, id: string, o: Partial<Options> = {}) => run(s, o).report.findings.find((f) => f.rule === id);
const utf16le = (s: string, bom = true) => {
  const b = new Uint8Array((bom ? 2 : 0) + s.length * 2);
  if (bom) b.set([0xff, 0xfe]);
  for (let i = 0; i < s.length; i++) { b[(bom ? 2 : 0) + i * 2] = s.charCodeAt(i) & 0xff; b[(bom ? 3 : 1) + i * 2] = s.charCodeAt(i) >> 8; }
  return b;
};

// Each rule: inputs it must fire on, and look-alikes it must not fire on.
const CASES: Record<string, { fires: (string | Uint8Array)[]; not: (string | Uint8Array)[] }> = {
  'CSV-001': { fires: ['a,b,c\n1,2\n3,4,5\n', 'a,b\n1,2,3\n'], not: ['a,b\n1,2\n', 'a,b\n1,"x,y"\n'] },
  'CSV-002': { fires: ['a,b\n1,"x\n2,3\n', 'a,b,c\n1,"x\n2,3,4\n5,6,7",8\n'], not: ['a,b,c\n1,"12 Main St\nSpringfield",x\n', 'a,b\n1,"x"\n'] },
  'CSV-003': { fires: ['a,b\n1,Smith, John\n'], not: ['a,b\n1,"Smith, John"\n', 'a,b,c\n1,2\n'] },
  'CSV-004': { fires: ['a,b\n1,"two\nlines"\n', 'a,b\r\n1,"two\r\nlines"\r\n'], not: ['a,b\n1,2\n'] },
  'CSV-005': { fires: [new Uint8Array([0x61, 0x2c, 0x62, 0x0a, 0x31, 0x2c, 0xe9, 0x0a]), 'a,b\n1,CafÃ©\n', 'a,b\n1,x�y\n'], not: ['a,b\n1,Café\n', 'a,b\n1,日本\n'] },
  'CSV-006': { fires: [new Uint8Array([0xef, 0xbb, 0xbf, ...enc('a,b\n1,2\n')]), utf16le('a,b\n1,2\n')], not: ['a,b\n1,2\n'] },
  'CSV-007': { fires: ['a,b\r\n1,2\n3,4\r\n', 'a,b\n1,2\r3,4\n'], not: ['a,b\r\n1,2\r\n', 'a,b\n1,"x\r\ny"\n'] },
  'CSV-008': { fires: ['id,id,name\n1,2,x\n', 'id,ID\n1,2\n'], not: ['id,name\n1,x\n'] },
  'CSV-009': { fires: ['a,,c\n1,2,3\n', 'a,b,\n1,2,3\n'], not: ['a,b,c\n1,2,3\n'] },
  'CSV-010': { fires: ['a,b\n1,x\u00A0y\n', 'a,b\n1,x\u200By\n', 'a,b\n1,x\u0007\n'], not: ['a,b\n1,x y\n', 'a,b\n1,"x\ny"\n'] },
  'CSV-011': { fires: ['n\n1\n2\n3\n4\nfive\n', 'd\n2026-01-01\n2026-01-02\n2026-01-03\n2026-01-04\nsoon\n'], not: ['code\nA1\nB2\n3\n4\n5\n', 'n\n1\n2\nNULL\n4\n5\n'] },
  'CSV-012': { fires: ['a,b\n1,2\n\n3,4\n', 'a,b\n1,2\n,\n'], not: ['a,b\n1,2\n', 'a,b\n1,""\n'] },
  'CSV-013': { fires: ['a,b\n1, x\n', 'a,b\n1,"x "\n'], not: ['a,b\n1,x\n', 'a,b\n1,x y\n'] },
  'CSV-014': { fires: ['a,b\n1,NULL\n2,\n3,x\n', 'a,b\n1,N/A\n2,null\n'], not: ['a,b\n1,\n2,\n', 'a,b\n1,"NULL"\n2,\n'] },
  'CSV-015': { fires: ['a,b\n1,2\na,b\n3,4\n', 'a,b\n1,2\nA ,B\n'], not: ['a,b\n1,2\n'] },
  'CSV-016': { fires: ['a,b\n1,"say \\"hi\\" now"\n', 'a,b\n1,5" pipe\n', 'a,b\n1,"x"y\n'], not: ['a,b\n1,"say ""hi"""\n'] },
  'CSV-017': { fires: ['a,b,c\n1,2,3\n4,5', 'a,b\n1,"open'], not: ['a,b,c\n1,2,3\n4,5,6', 'a,b,c\n1,2,3\n4,5\n'] },
  'CSV-018': { fires: ['a,b\n1,=SUM(A1)\n', 'a,b\n1,@cmd\n', 'a,b\n1,+x\n'], not: ['a,b\n1,-5\n2,+3.5\n3,-\n'] },
  'CSV-019': { fires: ['d\n2026-01-15\n01/22/2026\n', 'd\n13/01/2026\n01/13/2026\n', 'd\n01/02/2026\n03/04/2026\n'], not: ['d\n2026-01-15\n2026-02-01\n', 'd\n01/13/2026\n02/02/2026\n'] },
  'CSV-020': { fires: [`a,b\n1,${'x'.repeat(40000)}\n`, `a,b\n${Array.from({ length: 30 }, (_, i) => `${i},xy`).join('\n')}\n31,${'y'.repeat(2000)}\n`], not: ['a,b\n1,short\n', `a,b\n1,${'x'.repeat(1500)}\n2,${'y'.repeat(1400)}\n`] },
};

describe('CSV Autopsy rules', () => {
  it('has a case for every rule', () => expect(Object.keys(CASES).sort()).toEqual(RULES.map((r) => r.id)));
  for (const [id, c] of Object.entries(CASES)) {
    c.fires.forEach((s, i) => it(`${id} fires (${i + 1})`, () => expect(ids(s)).toContain(id)));
    c.not.forEach((s, i) => it(`${id} stays quiet (${i + 1})`, () => expect(ids(s)).not.toContain(id)));
  }

  it('separates confirmed from suspected', () => {
    expect(find('a,b\n1,"x\n2,3\n', 'CSV-002')?.status).toBe('confirmed');
    expect(find('a,b,c\n1,"x\n2,3,4\n5,6,7",8\n', 'CSV-002')?.status).toBe('suspected');
    expect(find('id,id\n1,2\n', 'CSV-008')?.status).toBe('confirmed');
    expect(find('id,ID\n1,2\n', 'CSV-008')?.status).toBe('suspected');
    expect(find('d\n01/02/2026\n03/04/2026\n', 'CSV-019')?.status).toBe('suspected');
    expect(find('d\n13/01/2026\n01/13/2026\n', 'CSV-019')?.status).toBe('confirmed');
  });
});

describe('CSV Autopsy valid files', () => {
  const valid = {
    'quoted commas': 'id,name\n1,"Lee, Jordan"\n2,"Ortiz, Sam"\n',
    'multiline fields': 'id,address\n1,"12 Main St\nSpringfield"\n2,"3 Elm Rd\r\nAkron"\n',
    'escaped quotes': 'id,note\n1,"5"" pipe"\n2,"say ""hi"""\n',
    'no final newline': 'id,name\n1,Ava',
  };
  for (const [name, s] of Object.entries(valid)) {
    it(`${name}: no structural findings`, () => {
      const r = run(s).report;
      expect(r.findings.filter((f) => f.severity !== 'info').map((f) => f.rule)).toEqual([]);
      expect(r.facts.malformed).toBe(0);
    });
  }

  it('reads multiline records with their physical lines', () => {
    const r = run('id,address\n1,"12 Main St\nSpringfield"\n2,x\n').report;
    expect(r.records).toBe(2);
    expect(r.lines).toBe(4);
    expect(find('id,address\n1,"12 Main St\nSpringfield"\n2,x\n', 'CSV-004')!.evidence[0]).toMatchObject({ line: 2, endLine: 3 });
  });

  it('handles empty and header-only files', () => {
    expect(run('').report).toMatchObject({ records: 0, findings: [], header: null });
    expect(run('a,b\n').report).toMatchObject({ records: 0, findings: [], header: ['a', 'b'], columns: 2 });
  });

  it('reads UTF-8 BOM, UTF-16 with and without BOM', () => {
    const bom = run(new Uint8Array([0xef, 0xbb, 0xbf, ...enc('a,b\n1,2\n')])).report;
    expect(bom).toMatchObject({ encoding: 'utf-8', bom: true, header: ['a', 'b'] });
    expect(run(utf16le('a,b\n1,é\n')).report).toMatchObject({ encoding: 'utf-16le', bom: true, header: ['a', 'b'], records: 1 });
    const nobom = run(utf16le('name,city\nAva,Austin\n', false)).report;
    expect(nobom).toMatchObject({ encoding: 'utf-16le', bom: false, header: ['name', 'city'] });
    expect(nobom.encodingNote).toMatch(/every other byte is zero/);
  });

  it('reads bytes that are not UTF-8 as Windows-1252 and says so', () => {
    const a = run(new Uint8Array([0x61, 0x2c, 0x62, 0x0a, 0x31, 0x2c, 0xe9, 0x0a]));
    expect(a.report.encoding).toBe('windows-1252');
    expect(a.text).toContain('é');
    expect(a.report.encodingNote).toMatch(/first at byte 6.*assumption/);
  });

  it('detects the delimiter and the header', () => {
    expect(run('a;b;c\n1;2;3\n').report.dialect.delimiter).toBe(';');
    expect(run('a\tb\n1\t2,5\n').report.dialect.delimiter).toBe('\t');
    expect(run('a|b|c\n1|2|3\n').report.dialect.delimiter).toBe('|');
    expect(run('1,2\n3,4\n').report).toMatchObject({ header: null, records: 2 });
    expect(run('1,2\n3,4\n', { header: 'yes' }).report).toMatchObject({ header: ['1', '2'], records: 1 });
  });

  it('gives exact byte offsets for UTF-8', () => {
    const f = find('h1,h2\né,2,3\nx,y,z\n', 'CSV-001')!;
    expect(f.evidence.map((e) => [e.line, e.byte])).toEqual([[2, 6], [3, 13]]);
    expect(find(new Uint8Array([0xef, 0xbb, 0xbf, ...enc('a,b\n1,2,3\n')]), 'CSV-001')!.evidence[0].byte).toBe(7);
  });

  it('reads backslash escapes when asked', () => {
    expect(ids('a,b\n1,"say \\"hi\\" now"\n', { escape: '\\' })).not.toContain('CSV-016');
    const fields: string[][] = [];
    scan('1,"say \\"hi\\""\n', { delimiter: ',', quote: '"', escape: '\\' }, (r) => void fields.push(r.fields));
    expect(fields).toEqual([['1', 'say "hi"']]);
  });
});

describe('CSV Autopsy example', () => {
  const r = run(EXAMPLE).report;
  it('finds what the example was built with', () => {
    expect(r.findings.map((f) => f.rule).sort()).toEqual(['CSV-001', 'CSV-003', 'CSV-004', 'CSV-007', 'CSV-010', 'CSV-011', 'CSV-013', 'CSV-014', 'CSV-018', 'CSV-019']);
  });
  it('matches the registry sample: line 10, 7 fields, expected 6', () => {
    expect(r.findings.find((f) => f.rule === 'CSV-001')!.evidence[0]).toMatchObject({ line: 10, actual: 7, expected: 6 });
  });
});

describe('CSV Autopsy repair', () => {
  const opts: RepairOptions = { lineEnding: 'lf', trim: [], nullColumns: [], nullTokens: [], uniqueHeaders: false, invisible: false, repeatedHeaders: false };
  it('quarantines malformed records instead of dropping them', () => {
    const a = run(EXAMPLE);
    const out = repair(a, opts);
    expect(out.quarantined).toBe(1);
    expect(out.kept).toBe(8);
    expect(out.quarantine).toContain('10,"7 fields, expected 6"');
    expect(out.kept + out.quarantined).toBe(a.report.records);
    expect(ids(out.csv)).not.toContain('CSV-001');
    expect(ids(out.csv)).not.toContain('CSV-007');
  });
  it('changes only what was chosen, and counts it', () => {
    const a = run('id,name,id\n1, Ava ,NULL\n2,Lee,N/A\n\n3,x\u00A0y,\n');
    const out = repair(a, { ...opts, trim: [1], nullColumns: [2], nullTokens: ['NULL', 'N/A'], uniqueHeaders: true, invisible: true });
    expect(out.csv).toBe('id,name,id_2\n1,Ava,\n2,Lee,\n3,x y,\n');
    expect(Object.fromEntries(out.changes.map((c) => [c.what.split(' ')[0], c.count]))).toMatchObject({ Values: 1, '"No': 2, Blank: 1, Column: 1 });
    expect(repair(a, opts).csv).toBe('id,name,id\n1, Ava ,NULL\n2,Lee,N/A\n3,x\u00A0y,\n');
  });
  it('quarantines repeated headers only when asked', () => {
    const a = run('a,b\n1,2\na,b\n');
    expect(repair(a, opts).kept).toBe(2);
    expect(repair(a, { ...opts, repeatedHeaders: true }).quarantine).toContain('repeated header');
  });
  it('keeps multiline values and quotes them', () => {
    expect(repair(run('a,b\r\n1,"x\r\ny, z"\r\n'), opts).csv).toBe('a,b\n1,"x\r\ny, z"\n');
  });
  it('numbers duplicate and empty names', () => expect(uniqueNames(['id', 'ID', '', 'id']).names).toEqual(['id', 'ID_2', 'column_3', 'id_3']));
});

describe('CSV Autopsy reader code', () => {
  it('fits the file', () => {
    const bom = run(new Uint8Array([0xef, 0xbb, 0xbf, ...enc('a;b\n1;"x\ny"\n2;NULL\n')])).report;
    expect(readerCode(bom, 'pandas')).toContain('encoding="utf-8-sig"');
    expect(readerCode(bom, 'pandas')).toContain('sep=";"');
    expect(readerCode(bom, 'pandas')).toContain('na_values=["NULL"]');
    expect(readerCode(bom, 'pyspark')).toContain('.option("multiLine", "true")');
    expect(readerCode(bom, 'pyspark')).toContain('.option("escape", "\\"")');
    expect(readerCode(bom, 'duckdb')).toContain("nullstr = ['', 'NULL']");
    const long = run(`a,b\n1,${'x'.repeat(200000)}\n`).report;
    expect(readerCode(long, 'python')).toContain('csv.field_size_limit(200704)');
    expect(readerCode(run('a,b\n1,"say \\"hi\\" now"\n').report, 'duckdb')).toContain("escape = '\\'");
  });
  it('escapes the file name in Python and SQL', () => {
    const r = run('a,b\n1,2\n').report;
    expect(readerCode(r, 'python', 'it\'s "x".csv')).toContain('open("it\'s \\"x\\".csv"');
    expect(readerCode(r, 'duckdb', "it's.csv")).toContain("read_csv('it''s.csv'");
  });
});

describe('CSV Autopsy exports', () => {
  it('never include cell values', () => {
    const r = run(EXAMPLE).report;
    for (const out of [toMarkdown(r), toJson(r)]) {
      for (const v of ['Ava', 'Houston', 'HYPERLINK', 'Boston', '1,050.00', 'example.com']) expect(out).not.toContain(v);
    }
    expect(JSON.parse(toJson(r)).findings[0].evidence[0]).not.toHaveProperty('raw');
    expect(expectFindingsFile(toJson(r), 'csv-autopsy').length).toBe(r.findings.length);
  });
  it('shows invisible characters', () => expect(visible('a\u00A0b\u200B\tc\r\n')).toBe('a[NBSP]b[ZWSP]→c␍␊\n'));
});

describe('CSV Autopsy speed', () => {
  it('reads 200,000 records in a few seconds', () => {
    const rows = Array.from({ length: 200000 }, (_, i) => `${i},Customer ${i},c${i}@example.com,2026-01-${String((i % 28) + 1).padStart(2, '0')},City ${i % 50},${(i * 1.5).toFixed(2)}`);
    const s = `id,name,email,signup_date,city,value\n${rows.join('\n')}\n`;
    const t = performance.now();
    const r = run(s).report;
    expect(r.records).toBe(200000);
    expect(r.findings).toEqual([]);
    expect(performance.now() - t).toBeLessThan(8000);
  });
  it('stays linear on hostile input', () => {
    const t = performance.now();
    run(`a,b\n${'"'.repeat(200001)}\n${'1,'.repeat(100000)}\n${' '.repeat(100000)}x\n`);
    expect(performance.now() - t).toBeLessThan(3000);
  });
});
