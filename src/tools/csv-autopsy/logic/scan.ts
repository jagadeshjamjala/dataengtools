// Quote-aware record scanner: logical records with their physical lines and char positions. Pure.
// Never splits on commas or newlines alone: a delimiter or line break inside quotes belongs to the value.

export type Dialect = { delimiter: string; quote: string; escape: '"' | '\\' };

export type Problem =
  | 'unclosed-quote' // a quoted value never closes: the rest of the file was read into it
  | 'text-after-quote' // "abc"def: characters between a closing quote and the delimiter
  | 'backslash-quote' // \" used as an escape in a file read with doubled quotes ("")
  | 'bare-quote'; // a quote character inside an unquoted value: 5" pipe

export type Rec = {
  fields: string[];
  quoted: boolean[];
  start: number; // char index of the first character
  end: number; // char index after the last character, before the line break
  line: number; // physical line the record starts on (1-based)
  endLine: number;
  term: '' | '\n' | '\r\n' | '\r'; // the line break that ended it ('' = end of file)
  problems: { kind: Problem; field: number }[];
};

/** Calls onRecord for each record; return false from it to stop early. */
export function scan(text: string, d: Dialect, onRecord: (r: Rec) => boolean | void): void {
  const D = d.delimiter.charCodeAt(0);
  const Q = d.quote.charCodeAt(0);
  const backslash = d.escape === '\\';
  const n = text.length;
  let i = 0;
  let line = 1;
  while (i < n) {
    const start = i;
    const startLine = line;
    const fields: string[] = [];
    const quoted: boolean[] = [];
    const problems: Rec['problems'] = [];
    let term: Rec['term'] = '';
    let end = n;
    for (;;) {
      if (text.charCodeAt(i) === Q) {
        i++;
        let buf = '';
        let seg = i;
        let closed = false;
        while (i < n) {
          const c = text.charCodeAt(i);
          if (backslash && c === 92 && i + 1 < n) {
            buf += text.slice(seg, i) + text[i + 1];
            i += 2;
            seg = i;
            continue;
          }
          if (c === Q) {
            if (text.charCodeAt(i + 1) === Q) {
              buf += text.slice(seg, i + 1);
              i += 2;
              seg = i;
              continue;
            }
            buf += text.slice(seg, i);
            i++;
            closed = true;
            break;
          }
          if (c === 10 || (c === 13 && text.charCodeAt(i + 1) !== 10)) line++;
          i++;
        }
        if (!closed) {
          buf += text.slice(seg, i);
          problems.push({ kind: 'unclosed-quote', field: fields.length });
        }
        const after = i;
        while (i < n) {
          const c = text.charCodeAt(i);
          if (c === D || c === 10 || c === 13) break;
          i++;
        }
        if (i > after) {
          problems.push({ kind: !backslash && text.charCodeAt(after - 2) === 92 ? 'backslash-quote' : 'text-after-quote', field: fields.length });
          buf += text.slice(after, i);
        }
        fields.push(buf);
        quoted.push(true);
      } else {
        const fs = i;
        let bare = false;
        while (i < n) {
          const c = text.charCodeAt(i);
          if (c === D || c === 10 || c === 13) break;
          if (c === Q) bare = true;
          i++;
        }
        if (bare) problems.push({ kind: 'bare-quote', field: fields.length });
        fields.push(text.slice(fs, i));
        quoted.push(false);
      }
      if (i >= n) break;
      const c = text.charCodeAt(i);
      if (c === D) {
        i++;
        continue;
      }
      end = i;
      if (c === 13 && text.charCodeAt(i + 1) === 10) {
        term = '\r\n';
        i += 2;
      } else {
        term = c === 13 ? '\r' : '\n';
        i++;
      }
      line++;
      break;
    }
    if (term === '') end = n;
    const endLine = term ? line - 1 : line;
    if (onRecord({ fields, quoted, start, end, line: startLine, endLine, term, problems }) === false) return;
  }
}
