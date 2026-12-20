import { describe, expect, test } from 'vitest';
import { loadText } from '../src/tools/data-quality/logic/load';
import { clear, forget, list, remember, subscribe, targets } from '../src/lib/workspace';

const f = (name: string, body = 'a,b\n1,2\n') => new File([body], name, { lastModified: 1 });

describe('workspace (files in this tab, memory only)', () => {
  test('remember once, forget, clear, notify', () => {
    clear();
    let n = 0;
    const off = subscribe(() => n++);
    remember([f('a.csv'), f('a.csv')], 'csv-autopsy');
    remember([f('a.csv')], 'data-quality');
    expect(list().map((e) => [e.file.name, e.from])).toEqual([['a.csv', 'csv-autopsy']]);
    remember([f('a.csv')], 'data-masking', 'masked'); // an output is a different entry
    expect(list()).toHaveLength(2);
    forget(list()[0].id);
    expect(list().map((e) => e.note)).toEqual(['masked']);
    clear();
    expect(list()).toEqual([]);
    off();
    expect(n).toBe(4);
  });
  test('targets: by extension and file count, never the current tool', () => {
    const ids = (files: string[], cur = 'csv-autopsy') => targets(files.map((name) => ({ name })), cur).map((t) => t.id).sort();
    expect(ids(['a.csv'])).toEqual(['data-masking', 'data-quality', 'schema-drift', 'sql-edge-cases']);
    expect(ids(['a.csv', 'b.csv'])).toEqual(['csv-autopsy', 'data-masking', 'join-explosion', 'mismatch', 'schema-drift', 'sql-edge-cases'].filter((x) => x !== 'csv-autopsy'));
    expect(ids(['a.parquet'], 'mismatch')).toEqual(['data-quality', 'parquet-inspector']);
    expect(ids(['a.json'], 'mismatch')).toContain('json-flattener');
    expect(ids(['a.sql'], 'data-quality')).toEqual(['schema-drift']);
    expect(ids(['a.xlsx'])).toEqual([]);
    expect(ids([])).toEqual([]);
  });
});

test('a binary file is refused by the shared text loader, never read as rows', () => {
  expect(() => loadText('\u0089PNG\r\n\u0000\u0000', 'image.csv')).toThrow(/NUL bytes/);
});
