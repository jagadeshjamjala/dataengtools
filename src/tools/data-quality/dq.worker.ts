// Loads and checks off the main thread; Cancel terminates it.
import type { Table } from '../mismatch/logic/types';
import { analyze } from './logic/analyze';
import type { Options } from './logic/checks';
import { loadText } from './logic/load';

type Msg = { text: string; name: string; options: Options } | { table: Table; options: Options };

self.onmessage = (e: MessageEvent<Msg>) => {
  try {
    const d = e.data;
    if ('table' in d) postMessage({ report: analyze(d.table, d.options) });
    else {
      const l = loadText(d.text, d.name);
      postMessage({ report: analyze(l.table, d.options, l.totalRows, l.malformed) });
    }
  } catch (err) {
    postMessage({ error: err instanceof RangeError ? 'Ran out of memory reading this file. Try a smaller extract.' : (err as Error).message });
  }
};
