// What a rule sees: tokens of the SQL and DDL, column types, and small helpers for reading operands.
import { readColumns, kindOf, type Col, type Kind } from './ddl';
import { tokenize, type Tok } from './tokenize';

export type Input = 'sql' | 'ddl';
export type Hit = {
  line: number;
  confidence: 'certain' | 'check';
  why: string;
  input?: Input; // default 'sql'
  grouped?: boolean; // noisy rules: collapsed into one low-ranked finding
};

export type Operand = {
  kind: Kind | 'unknown';
  col?: Col; // set when the operand is a column found in DDL
  name?: string; // column name, when the operand is a column
  literal?: Tok; // set when the operand is a single literal
  fn?: string; // set when the operand is f(...): the function name
  isNull?: boolean;
};

export type Ctx = {
  sql: Tok[];
  ddl: Tok[];
  col(name: string): Col | undefined;
  left(toks: Tok[], i: number): Operand; // operand ending just before toks[i]
  right(toks: Tok[], i: number): Operand; // operand starting just after toks[i]
  statementBounds(toks: Tok[], i: number): [number, number]; // [start, end) of the statement holding i
};

const INT_FUNCS = new Set(['COUNT', 'ROW_NUMBER', 'RANK', 'DENSE_RANK', 'LENGTH', 'LEN', 'CHARACTER_LENGTH', 'CHAR_LENGTH', 'EXTRACT', 'DATEDIFF', 'DATEPART']);
const STR_RESULT = new Set(['UPPER', 'LOWER', 'TRIM', 'RTRIM', 'LTRIM', 'SUBSTR', 'SUBSTRING', 'CONCAT', 'OTRANSLATE', 'OREPLACE', 'REPLACE']);
const KEYWORDS = new Set(['SELECT', 'SEL', 'FROM', 'WHERE', 'AND', 'OR', 'NOT', 'ON', 'AS', 'CASE', 'WHEN', 'THEN', 'ELSE', 'END', 'NULL', 'IS', 'IN', 'BY', 'HAVING', 'JOIN', 'SET']);

export function numKind(v: string): Kind {
  return /[.eE]/.test(v) ? 'dec' : 'int';
}

export function makeCtx(sqlText: string, ddlText = ''): Ctx {
  const sql = tokenize(sqlText);
  const ddl = tokenize(ddlText);
  const defs = readColumns(ddl);
  for (const [k, v] of readColumns(sql)) defs.set(k, [...(defs.get(k) ?? []), ...v]);

  const col = (name: string) => {
    const all = defs.get(name.toUpperCase());
    if (!all?.length) return undefined;
    // Same name in several tables: only trust it if every definition agrees on kind.
    return all.every((c) => c.kind === all[0].kind) ? all[0] : undefined;
  };

  const classifyGroup = (toks: Tok[], open: number, close: number, fnTok: Tok | undefined): Operand => {
    const fn = fnTok && fnTok.t === 'word' && !KEYWORDS.has(fnTok.u) ? fnTok.u : undefined;
    if (fn === 'CAST' || fn === 'TRY_CAST') {
      for (let j = close - 1; j > open; j--) if (toks[j].u === 'AS' && toks[j + 1]) return { kind: kindAfterAs(toks, j + 1), fn };
    }
    if (fn && INT_FUNCS.has(fn)) return { kind: 'int', fn };
    if (fn && STR_RESULT.has(fn)) return { kind: 'str', fn };
    if (fn) return { kind: 'unknown', fn };
    // bare (expr): a single literal or column inside
    if (close - open === 2) return single(toks[open + 1]);
    return { kind: 'unknown' };
  };

  const single = (t: Tok | undefined): Operand => {
    if (!t) return { kind: 'unknown' };
    if (t.t === 'num') return { kind: numKind(t.v), literal: t };
    if (t.t === 'str') return { kind: 'str', literal: t };
    if (t.u === 'NULL') return { kind: 'unknown', isNull: true, literal: t };
    if (t.t === 'ident' || (t.t === 'word' && !KEYWORDS.has(t.u))) {
      const c = col(t.v);
      return c ? { kind: c.kind, col: c, name: t.v } : { kind: 'unknown', name: t.v };
    }
    return { kind: 'unknown' };
  };

  return {
    sql,
    ddl,
    col,
    left(toks, i) {
      const p = toks[i - 1];
      if (!p) return { kind: 'unknown' };
      if (p.v === ')' && p.m >= 0) return classifyGroup(toks, p.m, i - 1, toks[p.m - 1]);
      return single(p);
    },
    right(toks, i) {
      let k = i + 1;
      if (toks[k]?.v === '-' || toks[k]?.v === '+') k++;
      const t = toks[k];
      if (!t) return { kind: 'unknown' };
      if (t.v === '(' && t.m >= 0) return classifyGroup(toks, k, t.m, undefined);
      if (toks[k + 1]?.v === '(' && toks[k + 1].m >= 0) return classifyGroup(toks, k + 1, toks[k + 1].m, t);
      while (toks[k + 1]?.v === '.' && toks[k + 2]) k += 2; // a.b.c -> c
      return single(toks[k]);
    },
    statementBounds(toks, i) {
      let s = i;
      while (s > 0 && toks[s - 1].v !== ';') s--;
      let e = i;
      while (e < toks.length && toks[e].v !== ';') e++;
      return [s, e];
    },
  };
}

export function kindAfterAs(toks: Tok[], k: number): Kind {
  const t = toks[k];
  if (!t) return 'other';
  let kind = kindOf(t.u);
  if (kind === 'dec' && toks[k + 1]?.v === '(') {
    const inner = toks.slice(k + 2, toks[k + 1].m).filter((x) => x.t === 'num');
    if (inner.length === 1 || (inner.length === 2 && Number(inner[1].v) === 0)) kind = 'int';
  }
  return kind;
}

/** Function call starting at toks[i] (a word followed by '('): returns its top-level argument token ranges. */
export function args(toks: Tok[], i: number): [number, number][] {
  const open = toks[i + 1];
  if (!open || open.v !== '(' || open.m < 0) return [];
  const out: [number, number][] = [];
  let s = i + 2;
  for (let j = i + 2; j <= open.m; j++) {
    const t = toks[j];
    if (t.v === '(' && t.m > j) { j = t.m; continue; }
    if (t.v === ',' || j === open.m) {
      if (j > s) out.push([s, j]);
      s = j + 1;
    }
  }
  return out;
}

