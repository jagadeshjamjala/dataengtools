// Value parsers used while testing a cause. Values stay text everywhere else.

// Unambiguous on purpose: the old \d+\.?\d* could split a digit run many ways, so one long cell took seconds.
const NUM = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
export const isNum = (v: string) => NUM.test(v.trim());
export const scaleOf = (v: string) => {
  const m = /\.(\d*)/.exec(v.trim().replace(/[eE].*$/, ''));
  return m ? m[1].length : 0;
};

const MONTHS: Record<string, number> = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, SEPT: 9, OCT: 10, NOV: 11, DEC: 12 };
const TIME = String.raw`(?:[ T](\d{1,2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,9}))?)?\s*([AaPp][Mm])?)?\s*(Z|[+-]\d{2}:?\d{2})?`;
const ISO = new RegExp(String.raw`^(\d{4})[-/](\d{1,2})[-/](\d{1,2})${TIME}$`);
const SLASH = new RegExp(String.raw`^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})${TIME}$`);
const MON = new RegExp(String.raw`^(\d{1,2})[ -]([A-Za-z]{3,4})[a-z]*[ -](\d{4})${TIME}$`);
const MON_FIRST = new RegExp(String.raw`^([A-Za-z]{3,4})[a-z]* (\d{1,2}),? (\d{4})${TIME}$`);
const COMPACT = /^(\d{4})(\d{2})(\d{2})$/;

export type Parsed = {
  /** Possible readings in ms on a naive (zone-less) clock. Two readings = day/month is ambiguous. */
  ms: number[];
  hasTime: boolean;
};

const valid = (y: number, m: number, d: number) => m >= 1 && m <= 12 && d >= 1 && d <= new Date(Date.UTC(y, m, 0)).getUTCDate();

function at(y: number, m: number, d: number, t: string[]): number {
  let hh = Number(t[0] ?? 0);
  const ap = t[4]?.toUpperCase();
  if (ap === 'PM' && hh < 12) hh += 12;
  if (ap === 'AM' && hh === 12) hh = 0;
  const frac = t[3] ? Number(`0.${t[3]}`) * 1000 : 0;
  return Date.UTC(y, m - 1, d, hh, Number(t[1] ?? 0), Number(t[2] ?? 0)) + Math.round(frac);
}

/** Parses common date / timestamp text. Offsets (Z, +05:00) are ignored here: wall-clock only. */
const MAX_DATE_LEN = 64; // the longest supported form is ~35 characters; longer cells skip the regexes (no slow backtracking)

export function parseTs(raw: string): Parsed | null {
  const v = raw.trim();
  if (v.length > MAX_DATE_LEN) return null;
  let m: RegExpExecArray | null;
  if ((m = ISO.exec(v))) {
    const [y, mo, d] = [+m[1], +m[2], +m[3]];
    return valid(y, mo, d) ? { ms: [at(y, mo, d, m.slice(4))], hasTime: !!m[4] } : null;
  }
  if ((m = SLASH.exec(v))) {
    const [p, q, y] = [+m[1], +m[2], +m[3]];
    const ms = new Set<number>();
    if (valid(y, p, q)) ms.add(at(y, p, q, m.slice(4))); // month first (US)
    if (valid(y, q, p)) ms.add(at(y, q, p, m.slice(4))); // day first
    return ms.size ? { ms: [...ms], hasTime: !!m[4] } : null;
  }
  if ((m = MON.exec(v)) && MONTHS[m[2].toUpperCase()]) {
    const [d, mo, y] = [+m[1], MONTHS[m[2].toUpperCase()], +m[3]];
    return valid(y, mo, d) ? { ms: [at(y, mo, d, m.slice(4))], hasTime: !!m[4] } : null;
  }
  if ((m = MON_FIRST.exec(v)) && MONTHS[m[1].toUpperCase()]) {
    const [mo, d, y] = [MONTHS[m[1].toUpperCase()], +m[2], +m[3]];
    return valid(y, mo, d) ? { ms: [at(y, mo, d, m.slice(4))], hasTime: !!m[4] } : null;
  }
  if ((m = COMPACT.exec(v))) {
    const [y, mo, d] = [+m[1], +m[2], +m[3]];
    return y >= 1900 && y <= 2100 && valid(y, mo, d) ? { ms: [at(y, mo, d, [])], hasTime: false } : null;
  }
  return null;
}
