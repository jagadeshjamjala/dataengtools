// Holds the loaded files and the masked result off the main thread. Cancel terminates it, which drops both.
// Error messages are fixed texts: a parser message could quote file content.
import type { Table } from '../mismatch/logic/types';
import { toCsv, toJson } from './logic/export';
import { keyed } from './logic/keyed';
import { loadForMasking, type MaskFile } from './logic/load';
import { mask, type Config } from './logic/mask';
import { columnInfo, suggest } from './logic/plan';
import type { Profile } from './logic/methods';
import type { Preserve } from './logic/mask';
import { verify } from './logic/verify';

export const PREVIEW = 5;
type Msg =
  | { type: 'load'; name: string; text: string }
  | { type: 'remove'; index: number }
  | { type: 'clear' }
  | { type: 'suggest'; profile: Profile; preserve: Preserve[] }
  | { type: 'mask'; config: Config; secret: string }
  | { type: 'download'; index: number };

let files: MaskFile[] = [];
let masked: Table[] | null = null;

const preview = (t: Table) => Array.from({ length: Math.min(PREVIEW, t.rows) }, (_, r) => t.data.map((c) => c[r]));
const summary = () => ({
  files: files.map((f) => ({ name: f.table.name, rows: f.table.rows, malformed: f.malformed, columns: f.table.columns, format: f.format, preview: preview(f.table) })),
  info: columnInfo(files.map((f) => f.table)),
});
const OWN = /^(the file is empty|it has NUL bytes: .*|expected an array of objects|line \d+ is not valid JSON.*|over [\d,]+ rows: .*)$/;

self.onmessage = async (e: MessageEvent<Msg>) => {
  const m = e.data;
  try {
    if (m.type === 'load') {
      let f: MaskFile;
      try {
        f = loadForMasking(m.text, m.name);
      } catch (err) {
        const msg = (err as Error).message;
        return postMessage({ error: `${m.name}: ${OWN.test(msg) ? msg : "couldn't read it as CSV or JSON"}.` });
      }
      files.push(f);
      masked = null;
      return postMessage({ summary: summary() });
    }
    if (m.type === 'clear') { files = []; masked = null; return postMessage({ summary: summary() }); }
    if (m.type === 'remove') { files.splice(m.index, 1); masked = null; return postMessage({ summary: summary() }); }
    const tables = files.map((f) => f.table);
    if (m.type === 'suggest') return postMessage({ config: suggest(tables, columnInfo(tables), m.profile, m.preserve) });
    if (m.type === 'mask') {
      const r = await mask(tables, m.config, await keyed(m.secret));
      masked = r.tables;
      return postMessage({ done: { checks: verify(tables, r.tables, m.config, files.map((f) => f.malformed)), notes: r.notes, preview: r.tables.map((t) => ({ columns: t.columns, rows: preview(t) })) } });
    }
    if (m.type === 'download') {
      if (!masked) return postMessage({ error: 'Mask the files first.' });
      const f = files[m.index];
      return postMessage({ file: { name: `masked_${f.table.name}`, text: f.format.json ? toJson(masked[m.index]) : toCsv(masked[m.index]), json: f.format.json } });
    }
  } catch (err) {
    postMessage({ error: err instanceof RangeError ? 'Ran out of memory. Try smaller files.' : 'Masking failed. Check the configuration and try again.' });
  }
};
