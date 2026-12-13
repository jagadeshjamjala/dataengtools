// Runs the autopsy and repairs off the main thread. Keeps the decoded file here, so a repair needs no second upload.
import { autopsy, type Autopsy, type Options } from './logic/analyze';
import { repair, type RepairOptions } from './logic/repair';

type Msg = { type: 'analyze'; bytes: ArrayBuffer; options: Options } | { type: 'repair'; options: RepairOptions };
let last: Autopsy | null = null;

self.onmessage = (e: MessageEvent<Msg>) => {
  try {
    if (e.data.type === 'analyze') {
      last = autopsy(new Uint8Array(e.data.bytes), e.data.options, (p) => postMessage({ type: 'progress', p }));
      postMessage({ type: 'report', report: last.report });
    } else if (last) {
      postMessage({ type: 'repaired', result: repair(last, e.data.options) });
    }
  } catch (err) {
    postMessage({ type: 'error', error: err instanceof RangeError ? 'Ran out of memory reading this file. Try a smaller extract.' : String(err) });
  }
};
