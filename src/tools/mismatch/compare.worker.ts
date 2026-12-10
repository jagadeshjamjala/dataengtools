// Runs the comparison off the main thread so large files never freeze the page.
import { compare } from './logic/compare';

self.onmessage = (e: MessageEvent<Parameters<typeof compare>>) => {
  try {
    postMessage({ ok: true, report: compare(...e.data) });
  } catch (err) {
    postMessage({ ok: false, error: err instanceof RangeError ? 'Ran out of memory comparing these files. Try smaller extracts, or no-export mode.' : String(err) });
  }
};
