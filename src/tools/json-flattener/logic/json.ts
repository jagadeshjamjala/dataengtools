// A small JSON reader. Pure: no DOM.
// Written instead of JSON.parse because it (1) keeps every number's source text, so 9007199254740993 is never rounded
// (JSON.parse source access is ES2025 and not in every browser), (2) reports the line and column of an error the same way
// in every browser, and (3) can stop after the records it needs. All values are structured-cloneable (worker-safe).

/** A number as written in the source. Objects are Maps, so any plain object is a number. */
export type JNum = { num: string };
export type JValue = null | boolean | string | JNum | JValue[] | Map<string, JValue>;

export const isNum = (v: JValue): v is JNum => !!v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Map);
export const isObj = (v: JValue): v is Map<string, JValue> => v instanceof Map;

export class JsonError extends Error {
  constructor(readonly what: string, readonly line: number, readonly column: number) {
    super(`${what} at line ${line}, column ${column}`);
  }
}

export type Parsed = {
  records: JValue[]; // the first `limit` records
  total: number; // records read (all of them, unless `truncated`)
  format: 'array' | 'object' | 'lines'; // an array of records, one record, or one record per line (NDJSON)
  truncated: boolean; // the text was cut short (a sample of a big file), so `total` is a lower bound
};

const WS = new Set([' ', '\t', '\n', '\r']);
const MAX_DEPTH = 1000; // stops deeply nested hostile input before the call stack does

export function parseRecords(text: string, limit = Infinity, truncated = false): Parsed {
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0; // BOM
  const records: JValue[] = [];
  let total = 0;
  const keep = (v: JValue) => { if (records.length < limit) records.push(v); total++; };

  const fail = (what: string, at = i): never => {
    let line = 1, col = 1;
    for (let k = 0; k < at && k < text.length; k++) {
      if (text[k] === '\n') { line++; col = 1; } else col++;
    }
    throw new JsonError(what, line, col);
  };
  const ws = () => { while (i < text.length && WS.has(text[i])) i++; };
  const describe = (c: string | undefined) => (c === undefined ? 'end of text' : `"${c}"`);

  function value(depth: number): JValue {
    if (depth > MAX_DEPTH) fail('Nested too deeply');
    ws();
    const c = text[i];
    if (c === '{') {
      i++;
      const obj = new Map<string, JValue>();
      ws();
      if (text[i] === '}') { i++; return obj; }
      for (;;) {
        ws();
        if (text[i] !== '"') fail(`Expected a key in double quotes, found ${describe(text[i])}`);
        const k = string();
        ws();
        if (text[i] !== ':') fail(`Expected ":" after a key, found ${describe(text[i])}`);
        i++;
        obj.set(k, value(depth + 1)); // a repeated key keeps the last value, as JSON.parse does
        ws();
        if (text[i] === ',') { i++; continue; }
        if (text[i] === '}') { i++; return obj; }
        fail(`Expected "," or "}", found ${describe(text[i])}`);
      }
    }
    if (c === '[') {
      i++;
      const arr: JValue[] = [];
      ws();
      if (text[i] === ']') { i++; return arr; }
      for (;;) {
        arr.push(value(depth + 1));
        ws();
        if (text[i] === ',') { i++; continue; }
        if (text[i] === ']') { i++; return arr; }
        fail(`Expected "," or "]", found ${describe(text[i])}`);
      }
    }
    if (c === '"') return string();
    if (c === '-' || (c >= '0' && c <= '9')) return number();
    for (const [word, v] of [['true', true], ['false', false], ['null', null]] as const) {
      if (text.startsWith(word, i)) { i += word.length; return v; }
    }
    return fail(`Unexpected ${describe(c)}`);
  }

  function string(): string {
    const start = i++;
    let out = '';
    let run = i;
    for (;;) {
      if (i >= text.length) fail('Unterminated string', start);
      const ch = text.charCodeAt(i);
      if (ch === 0x22) { out += text.slice(run, i++); return out; }
      if (ch < 0x20) fail('Control character in a string (a raw line break or tab must be written \\n or \\t)');
      if (ch !== 0x5c) { i++; continue; }
      out += text.slice(run, i);
      const e = text[i + 1];
      const simple: Record<string, string> = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
      if (e in simple) { out += simple[e]; i += 2; }
      else if (e === 'u' && /^[0-9a-fA-F]{4}$/.test(text.slice(i + 2, i + 6))) { out += String.fromCharCode(parseInt(text.slice(i + 2, i + 6), 16)); i += 6; }
      else fail('Bad escape in a string');
      run = i;
    }
  }

  function number(): JNum {
    const m = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
    m.lastIndex = i;
    const r = m.exec(text);
    if (!r) return fail('Bad number');
    i += r[0].length;
    if (/[0-9.eE+-]/.test(text[i] ?? '')) fail('Bad number');
    return { num: r[0] };
  }

  /** Runs `read`, and treats an error at the cut-off end of a sampled file as the end of the sample. */
  const sampleSafe = (read: () => void) => {
    try { read(); } catch (e) {
      if (!(truncated && e instanceof JsonError && total > 0 && i >= text.length - 1)) throw e;
    }
  };

  ws();
  if (i >= text.length) fail('No JSON found');
  if (text[i] === '[') {
    // An array of records: read element by element, so a sample can stop early.
    i++;
    ws();
    if (text[i] === ']') { i++; ws(); if (i < text.length) fail(`Unexpected ${describe(text[i])} after the array`); return { records, total, format: 'array', truncated }; }
    let done = false;
    sampleSafe(() => {
      for (;;) {
        keep(value(1));
        ws();
        if (text[i] === ',') { i++; continue; }
        if (text[i] === ']') { i++; break; }
        fail(`Expected "," or "]", found ${describe(text[i])}`);
      }
      ws();
      if (i < text.length) fail(`Unexpected ${describe(text[i])} after the array`);
      done = true;
    });
    return { records, total, format: 'array', truncated: truncated && !done };
  }
  // One value, or several separated by whitespace (NDJSON / JSON Lines, or pretty-printed objects one after another).
  let done = false;
  sampleSafe(() => {
    for (;;) {
      keep(value(0));
      ws();
      if (i >= text.length) break;
    }
    done = true;
  });
  return { records, total, format: total === 1 && done ? 'object' : 'lines', truncated: truncated && !done };
}

/** Minified JSON text for a value, numbers as written (as engines print JSON). */
export function toJsonText(v: JValue): string {
  if (v === null) return 'null';
  if (typeof v === 'boolean') return String(v);
  if (typeof v === 'string') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(toJsonText).join(',')}]`;
  if (isObj(v)) return `{${[...v].map(([k, x]) => `${JSON.stringify(k)}:${toJsonText(x)}`).join(',')}}`;
  return v.num;
}
