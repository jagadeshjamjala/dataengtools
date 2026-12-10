// Reads column types from CREATE TABLE statements. Types turn "check" findings into "certain" (or silence them).
import type { Tok } from './tokenize';

export type Kind = 'int' | 'dec' | 'str' | 'other';
export type Col = {
  kind: Kind;
  fixedChar: boolean; // CHAR(n), blank-padded
  caseInsensitive: boolean | null; // from NOT CASESPECIFIC / CASESPECIFIC / COLLATE *_CI_ / *_CS_; null = not stated
  notNull: boolean;
};

const INT = new Set(['INTEGER', 'INT', 'SMALLINT', 'BIGINT', 'BYTEINT', 'TINYINT']);
const DEC = new Set(['DECIMAL', 'DEC', 'NUMERIC', 'NUMBER', 'FLOAT', 'REAL', 'DOUBLE', 'MONEY', 'SMALLMONEY']);
const STR = new Set(['CHAR', 'CHARACTER', 'VARCHAR', 'NCHAR', 'NVARCHAR', 'CLOB', 'TEXT', 'NTEXT', 'STRING']);
const NOT_COLUMNS = new Set(['CONSTRAINT', 'PRIMARY', 'UNIQUE', 'INDEX', 'FOREIGN', 'CHECK', 'PARTITION', 'KEY', 'PERIOD']);

export function kindOf(typeWord: string): Kind {
  return INT.has(typeWord) ? 'int' : DEC.has(typeWord) ? 'dec' : STR.has(typeWord) ? 'str' : 'other';
}

/** name (upper) -> every definition seen; callers use colType() to get one unambiguous answer. */
export function readColumns(toks: Tok[]): Map<string, Col[]> {
  const cols = new Map<string, Col[]>();
  for (let i = 0; i < toks.length; i++) {
    if (toks[i].u !== 'CREATE') continue;
    let k = i + 1;
    while (k < toks.length && toks[k].u !== 'TABLE' && k - i < 8) k++;
    if (toks[k]?.u !== 'TABLE') continue;
    k++;
    while (k < toks.length && toks[k].v !== '(' && toks[k].u !== 'AS') k++; // skip name and table options
    const open = toks[k];
    if (!open || open.v !== '(' || open.m < 0) continue;
    if (['SELECT', 'SEL', 'WITH'].includes(toks[k + 1]?.u)) continue; // CREATE ... AS (SELECT ...)
    let start = k + 1;
    for (let j = k + 1; j <= open.m; j++) {
      const tk = toks[j];
      if (tk.v === '(' && tk.m > j) { j = tk.m; continue; }
      if (tk.v === ',' || j === open.m) {
        addColumn(toks, start, j, cols);
        start = j + 1;
      }
    }
    i = open.m;
  }
  return cols;
}

function addColumn(toks: Tok[], from: number, to: number, cols: Map<string, Col[]>) {
  const name = toks[from];
  const type = toks[from + 1];
  if (!name || !type || from + 1 >= to || (name.t !== 'word' && name.t !== 'ident') || NOT_COLUMNS.has(name.u)) return;
  let typeWord = type.u;
  if ((typeWord === 'CHARACTER' || typeWord === 'CHAR') && toks[from + 2]?.u === 'VARYING') typeWord = 'VARCHAR';
  if (typeWord === 'DOUBLE' && toks[from + 2]?.u === 'PRECISION') typeWord = 'DOUBLE';
  let kind = kindOf(typeWord);
  // DECIMAL(p) or DECIMAL(p,0) holds no fraction
  if (kind === 'dec' && toks[from + 2]?.v === '(') {
    const inner = toks.slice(from + 3, toks[from + 2].m).filter((t) => t.t === 'num');
    if (inner.length === 1 || (inner.length === 2 && Number(inner[1].v) === 0)) kind = 'int';
  }
  let ci: boolean | null = null;
  let notNull = false;
  for (let j = from + 2; j < to; j++) {
    const u = toks[j].u;
    if (u === 'CASESPECIFIC' || u === 'CS') ci = toks[j - 1]?.u === 'NOT' ? true : false;
    if (u === 'COLLATE' && toks[j + 1]) ci = /_CI(_|$)/i.test(toks[j + 1].v) ? true : /_CS(_|$)/i.test(toks[j + 1].v) ? false : ci;
    if (u === 'NULL' && toks[j - 1]?.u === 'NOT') notNull = true;
    if (u === 'PRIMARY' && toks[j + 1]?.u === 'KEY') notNull = true;
  }
  const col: Col = { kind, fixedChar: typeWord === 'CHAR' || typeWord === 'CHARACTER' || typeWord === 'NCHAR', caseInsensitive: ci, notNull };
  const key = name.u;
  cols.set(key, [...(cols.get(key) ?? []), col]);
}
