// Loads and checks off the main thread and keeps the loaded files, so a rule change re-runs without re-reading.
// Cancel terminates it (and drops the files).
import type { Table } from '../mismatch/logic/types';
import { analyze } from './logic/analyze';
import type { Options } from './logic/checks';
import type { CompareOptions } from './logic/compare';
import { loadText } from './logic/load';
import { failedRowsCsv, type Rule } from './logic/rules';

export type Slot = 'main' | 'baseline' | 'related';
type Run = { options: Options; compare: CompareOptions; rules: Rule[] };
type Msg =
  | ({ type: 'load'; slot: Slot; name: string } & ({ text: string } | { table: Table }) & Run)
  | ({ type: 'remove'; slot: Slot; name: string } & Run)
  | ({ type: 'run' } & Run)
  | { type: 'failed'; rule: Rule };

let main: { table: Table; totalRows: number; malformed: number } | null = null;
let baseline: Table | null = null;
const related = new Map<string, Table>();

self.onmessage = (e: MessageEvent<Msg>) => {
  const m = e.data;
  try {
    if (m.type === 'failed') return postMessage({ failed: main ? failedRowsCsv(m.rule, main.table, related) : '', rule: m.rule });
    if (m.type === 'load') {
      const l = 'table' in m ? { table: { ...m.table, name: m.name }, totalRows: m.table.rows, malformed: 0 } : loadText(m.text, m.name);
      if (m.slot === 'main') main = l;
      else if (m.slot === 'baseline') baseline = l.table;
      else related.set(m.name, l.table);
    } else if (m.type === 'remove') {
      if (m.slot === 'baseline') baseline = null;
      else if (m.slot === 'related') related.delete(m.name);
    }
    if (!main) return postMessage({ report: null });
    postMessage({ report: analyze(main.table, m.options, main.totalRows, main.malformed, { baseline: baseline ?? undefined, related: [...related.values()], rules: m.rules, compare: m.compare }) });
  } catch (err) {
    postMessage({ error: err instanceof RangeError ? 'Ran out of memory reading this file. Try a smaller extract.' : `${'name' in m ? `${m.name}: ` : ''}${(err as Error).message}` });
  }
};
