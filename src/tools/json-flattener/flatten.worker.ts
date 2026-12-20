// Reads a dropped JSON file off the main thread. A file over FULL_LIMIT is sampled: only its first SAMPLE_BYTES are read.
import { JsonError, parseRecords } from './logic/json';
import { FULL_LIMIT, RECORD_LIMIT, SAMPLE_BYTES } from './logic/limits';

self.onmessage = async (e: MessageEvent<File>) => {
  const f = e.data;
  const sampled = f.size > FULL_LIMIT;
  try {
    const text = await (sampled ? f.slice(0, SAMPLE_BYTES) : f).text();
    postMessage({ parsed: parseRecords(text, RECORD_LIMIT, sampled) });
  } catch (err) {
    postMessage({
      error: err instanceof JsonError ? { what: err.what, line: err.line, column: err.column }
        : err instanceof RangeError ? 'Ran out of memory reading this file. Try a smaller extract.' : String(err),
    });
  }
};
