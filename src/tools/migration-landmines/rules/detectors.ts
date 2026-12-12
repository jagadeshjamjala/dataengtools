// Detectors shared by the Teradata and SQL Server rules. They match tokens only, never raw text.
import { args, kindAfterAs, numKind, type Ctx, type Hit, type Operand } from '../logic/ctx';
import type { Tok } from '../logic/tokenize';

const describe = (o: Operand) => o.literal?.v ?? o.name ?? 'an expression';
/** Tokens as SQL text, without spaces around dots. */
const text = (toks: Tok[]) => toks.map((t) => t.v).join(' ').replace(/ \. /g, '.');

/** a / b where both sides may be integers. */
export function intDivision(ctx: Ctx): Hit[] {
  const out: Hit[] = [];
  ctx.sql.forEach((t, i) => {
    if (t.v !== '/') return;
    const a = ctx.left(ctx.sql, i);
    const b = ctx.right(ctx.sql, i);
    const kinds = [a.kind, b.kind];
    if (kinds.some((k) => k !== 'int' && k !== 'unknown')) return; // a decimal, string or other on either side: not integer division
    if (kinds.every((k) => k === 'int')) {
      out.push({ line: t.line, confidence: 'certain', why: `Both sides are integers (${describe(a)} / ${describe(b)}), so the source truncates.` });
    } else {
      out.push({ line: t.line, confidence: 'check', why: 'Integer division if both sides are integers. Add DDL to make this certain.' });
    }
  });
  return out;
}

const INT_TYPES = new Set(['INTEGER', 'INT', 'SMALLINT', 'BIGINT', 'BYTEINT', 'TINYINT']);

function castHit(ctx: Ctx, line: number, toks: Tok[], from: number, to: number): Hit | null {
  while (to - from >= 3 && toks[from + 1].v === '.') from += 2; // a.b -> b
  if (to - from === 1) {
    const t = toks[from];
    if (t.t === 'num') return numKind(t.v) === 'dec' ? { line, confidence: 'certain', why: `${t.v} has a fraction: truncated in the source, rounded in {target}.` } : null;
    const c = t.t === 'word' || t.t === 'ident' ? ctx.col(t.v) : undefined;
    if (c?.kind === 'dec') return { line, confidence: 'certain', why: `${t.v} is a decimal column (from DDL).` };
    if (c) return null; // integer, string or other: no fraction to lose
  }
  // CAST(CAST(x AS DECIMAL(..)) AS INT) and friends
  if (toks[from].u === 'CAST' && toks[to - 1].v === ')') {
    for (let j = to - 2; j > from; j--) if (toks[j].u === 'AS') {
      const k = kindAfterAs(toks, j + 1);
      if (k === 'int' || k === 'str') return null;
      if (k === 'dec') return { line, confidence: 'certain', why: 'The inner value is cast to a decimal type.' };
      break;
    }
  }
  return { line, confidence: 'check', why: 'If this value can have a fraction, the source truncates it and {target} rounds it.' };
}

/** CAST(x AS INTEGER), and CONVERT(INT, x) when sqlserver. */
export function decimalToInt(ctx: Ctx, convert: boolean): Hit[] {
  const out: Hit[] = [];
  const toks = ctx.sql;
  toks.forEach((t, i) => {
    if ((t.u === 'CAST' || t.u === 'TRY_CAST') && toks[i + 1]?.v === '(') {
      const close = toks[i + 1].m;
      if (close < 0) return;
      let as = -1;
      for (let j = close - 1; j > i + 1; j--) if (toks[j].u === 'AS') { as = j; break; }
      if (as < 0 || !INT_TYPES.has(toks[as + 1]?.u)) return;
      const h = castHit(ctx, t.line, toks, i + 2, as);
      if (h) out.push(h);
    } else if (convert && t.u === 'CONVERT') {
      const a = args(toks, i);
      if (a.length < 2 || a[0][1] - a[0][0] !== 1 || !INT_TYPES.has(toks[a[0][0]].u)) return;
      const h = castHit(ctx, t.line, toks, a[1][0], a[1][1]);
      if (h) out.push(h);
    }
  });
  return out;
}

const ROW_PICKERS = new Set(['ROW_NUMBER', 'RANK', 'DENSE_RANK', 'FIRST_VALUE', 'LAST_VALUE']);

/** Ascending ORDER BY items without NULLS FIRST/LAST. Raised when the order picks rows; grouped otherwise. */
export function nullOrdering(ctx: Ctx, source: 'teradata' | 'sqlserver'): Hit[] {
  const out: Hit[] = [];
  const toks = ctx.sql;
  toks.forEach((t, i) => {
    if (t.u !== 'ORDER' || toks[i + 1]?.u !== 'BY') return;
    // Inside OVER (...)? Find the enclosing paren and the function before OVER.
    let windowFn: string | undefined;
    let end = toks.length;
    for (let j = i - 1; j >= 0; j--) {
      if (toks[j].v === ')' && toks[j].m >= 0 && toks[j].m < j) { j = toks[j].m; continue; }
      if (toks[j].v === '(') {
        end = toks[j].m < 0 ? toks.length : toks[j].m;
        if (toks[j - 1]?.u === 'OVER') {
          const fnClose = toks[j - 2];
          windowFn = fnClose?.v === ')' && fnClose.m > 0 ? toks[fnClose.m - 1]?.u : undefined;
        }
        break;
      }
      if (toks[j].v === ';') break;
    }
    const [s, e] = ctx.statementBounds(toks, i);
    const stmt = toks.slice(s, e);
    const hasTop = stmt.some((x) => x.u === 'TOP');
    const qualify = stmt.some((x) => x.u === 'QUALIFY');
    const picks =
      windowFn && ROW_PICKERS.has(windowFn)
        ? source === 'teradata' ? qualify || hasTop : true // SQL Server has no QUALIFY: ROW_NUMBER is filtered in an outer query
        : !windowFn && hasTop;
    // Walk the ORDER BY items.
    let itemStart = i + 2;
    for (let j = i + 2; j <= Math.min(end, e); j++) {
      const x = toks[j];
      if (x && x.v === '(' && x.m > j) { j = x.m; continue; }
      const stop = !x || j === end || j === e || ['ROWS', 'RANGE', 'LIMIT', 'QUALIFY', 'HAVING', 'UNION', 'OFFSET', 'FETCH', 'FOR'].includes(x.u) || (x.v === ')' && x.m < j);
      if (stop || x.v === ',') {
        const item = toks.slice(itemStart, j);
        if (item.length && !item.some((y) => y.u === 'DESC' || y.u === 'NULLS')) {
          const c = item.length === 1 ? ctx.col(item[0].v) : undefined;
          if (!c?.notNull && !(item.length === 1 && (item[0].t === 'num' || item[0].t === 'str'))) {
            const what = text(item).slice(0, 40);
            out.push(
              picks
                ? { line: item[0].line, confidence: 'check', why: `Ordering by ${what} picks which rows are kept; if it can be NULL, a different row wins.` }
                : { line: item[0].line, confidence: 'check', why: `Ascending order by ${what}.`, grouped: true },
            );
          }
        }
        itemStart = j + 1;
        if (stop) break;
      }
    }
  });
  return out;
}

const CMP = new Set(['=', '<>', '!=']);

/** String comparisons. kind 'case' or 'spaces'. Raised when DDL shows a string column; grouped otherwise. */
export function stringCompare(ctx: Ctx, kind: 'case' | 'spaces', source: 'teradata' | 'sqlserver'): Hit[] {
  const out: Hit[] = [];
  const safeFns = kind === 'case' ? ['UPPER', 'LOWER'] : ['RTRIM', 'TRIM'];
  const toks = ctx.sql;
  toks.forEach((t, i) => {
    if (CMP.has(t.v)) {
      const a = ctx.left(toks, i);
      const b = ctx.right(toks, i);
      if (a.kind === 'int' || a.kind === 'dec' || b.kind === 'int' || b.kind === 'dec' || a.isNull || b.isNull) return;
      if (a.kind === 'other' || b.kind === 'other') return;
      if ((a.fn && safeFns.includes(a.fn)) || (b.fn && safeFns.includes(b.fn))) return;
      const col = a.col?.kind === 'str' ? a.col : b.col?.kind === 'str' ? b.col : undefined;
      if (col) {
        if (kind === 'case') {
          if (col.caseInsensitive === false) return; // CASESPECIFIC / _CS_ column: case-sensitive like every target
          out.push({
            line: t.line,
            confidence: col.caseInsensitive ? 'certain' : 'check',
            why: col.caseInsensitive
              ? 'The DDL declares this string column case-insensitive.'
              : source === 'teradata'
                ? 'String column (from DDL): case-insensitive in Teradata session mode unless declared CASESPECIFIC.'
                : 'String column (from DDL): case-insensitive under the usual _CI_ collation.',
          });
        } else {
          out.push({ line: t.line, confidence: col.fixedChar ? 'certain' : 'check', why: col.fixedChar ? 'CHAR column (from DDL): values are blank-padded.' : 'String column (from DDL): trailing spaces would be ignored in the source.' });
        }
        return;
      }
      out.push({ line: t.line, confidence: 'check', why: 'Compares values that may be strings.', grouped: true });
    } else if (kind === 'case' && ((t.u === 'GROUP' && toks[i + 1]?.u === 'BY') || t.u === 'DISTINCT')) {
      out.push({ line: t.line, confidence: 'check', why: `${t.u === 'DISTINCT' ? 'DISTINCT' : 'GROUP BY'} may merge values that differ only in case.`, grouped: true });
    }
  });
  return out;
}

/** PRIMARY KEY / UNIQUE (incl. UNIQUE PRIMARY INDEX) in SQL or DDL. */
export function constraints(ctx: Ctx): Hit[] {
  const out: Hit[] = [];
  for (const [input, toks] of [['sql', ctx.sql], ['ddl', ctx.ddl]] as const) {
    toks.forEach((t, i) => {
      if (t.u === 'PRIMARY' && toks[i + 1]?.u === 'KEY') out.push({ line: t.line, input, confidence: 'certain', why: 'PRIMARY KEY: {target} stores duplicates without error.' });
      if (t.u === 'UNIQUE' && toks[i - 1]?.u !== 'SELECT') {
        const upi = toks[i + 1]?.u === 'PRIMARY' && toks[i + 2]?.u === 'INDEX';
        out.push({ line: t.line, input, confidence: 'certain', why: upi ? 'UNIQUE PRIMARY INDEX: {target} has no such index and stores duplicates.' : 'UNIQUE: {target} stores duplicates without error.' });
      }
    });
  }
  return out;
}
