// Tokenizer: understands comments, strings, quoted identifiers, parentheses and line numbers.
// Comments are dropped, so no rule can ever fire inside one. Never throws: malformed input just ends early.

export type Tok = {
  t: 'word' | 'ident' | 'str' | 'num' | 'op';
  v: string; // raw text (for ident/str: the content without quotes)
  u: string; // upper-cased v, for keyword matching
  line: number; // 1-based
  m: number; // index of the matching paren for '(' / ')', else -1
};

const OPS2 = new Set(['<>', '!=', '<=', '>=', '||', '::']);

export function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  const stack: number[] = [];
  let i = 0;
  let line = 1;
  const n = src.length;
  const push = (t: Tok['t'], v: string, at: number) => out.push({ t, v, u: v.toUpperCase(), line: at, m: -1 });
  const countLines = (from: number, to: number) => {
    for (let k = from; k < to; k++) if (src.charCodeAt(k) === 10) line++;
  };

  while (i < n) {
    const c = src[i];
    if (c === '\n') { line++; i++; continue; }
    if (c === ' ' || c === '\t' || c === '\r' || c === '\f') { i++; continue; }
    if (c === '-' && src[i + 1] === '-') { while (i < n && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      const stop = end === -1 ? n : end + 2;
      countLines(i, stop);
      i = stop;
      continue;
    }
    // 'string' with '' escapes; N'...' (SQL Server unicode) is the same thing.
    if (c === "'" || ((c === 'N' || c === 'n') && src[i + 1] === "'" && !/[\w$#@]/.test(src[i - 1] ?? ''))) {
      const at = line;
      let k = c === "'" ? i + 1 : i + 2;
      let v = '';
      while (k < n) {
        if (src[k] === "'") {
          if (src[k + 1] === "'") { v += "'"; k += 2; continue; }
          k++;
          break;
        }
        v += src[k++];
      }
      countLines(i, k);
      push('str', v, at);
      i = k;
      continue;
    }
    // "quoted", [bracketed] and `backtick` identifiers
    if (c === '"' || c === '[' || c === '`') {
      const close = c === '[' ? ']' : c;
      const at = line;
      let k = i + 1;
      let v = '';
      while (k < n) {
        if (src[k] === close) {
          if (close !== ']' && src[k + 1] === close) { v += close; k += 2; continue; }
          k++;
          break;
        }
        v += src[k++];
      }
      countLines(i, k);
      push('ident', v, at);
      i = k;
      continue;
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      const mt = /^(\d*\.?\d*(?:[eE][+-]?\d+)?)/.exec(src.slice(i, i + 64))!;
      push('num', mt[1], line);
      i += mt[1].length;
      continue;
    }
    if (/[A-Za-z_#@$]/.test(c)) {
      let k = i + 1;
      while (k < n && /[\w$#@]/.test(src[k])) k++;
      push('word', src.slice(i, k), line);
      i = k;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (OPS2.has(two)) { push('op', two, line); i += 2; continue; }
    push('op', c, line);
    if (c === '(') stack.push(out.length - 1);
    else if (c === ')' && stack.length) {
      const open = stack.pop()!;
      out[open].m = out.length - 1;
      out[out.length - 1].m = open;
    }
    i++;
  }
  return out;
}
