// Value-level classifiers shared by the rules, the repair and the inspector. Pure.
import { isNum } from '../../mismatch/logic/parse';

/** Common spellings of "no value". Some (NA, None) can be real values: findings about them say "check". */
export const NULL_TOKENS = new Set(['NULL', 'null', 'Null', 'N/A', 'n/a', 'NA', 'na', 'None', 'none', 'nil', 'NaN', 'nan', '-', '\\N', '#N/A', '(null)']);
export const isNullish = (v: string) => v === '' || NULL_TOKENS.has(v.trim());

// Characters you can't see that change a value: controls (not tab/CR/LF), no-break and zero-width spaces, soft hyphen, BOM.
export const INVISIBLE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u00A0\u00AD\u200B-\u200F\u2028\u2029\u2060\uFEFF]/;
const INVISIBLE_G = new RegExp(INVISIBLE.source, 'g');

const NAMES: Record<string, string> = {
  '\u00A0': '[NBSP]', '\u00AD': '[SHY]', '\u200B': '[ZWSP]', '\u200C': '[ZWNJ]', '\u200D': '[ZWJ]', '\u200E': '[LRM]',
  '\u200F': '[RLM]', '\u2028': '[LSEP]', '\u2029': '[PSEP]', '\u2060': '[WJ]', '\uFEFF': '[BOM]', '\t': '→', '\r': '␍', '\n': '␊\n',
};
/** Raw text with invisible characters and line breaks made visible, for the inspector. */
export const visible = (s: string) =>
  s.replace(/[\t\r\n]/g, (c) => NAMES[c]).replace(INVISIBLE_G, (c) => NAMES[c] ?? `[U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}]`);

/** Removes invisible characters; a no-break space becomes a normal space. */
export const cleanInvisible = (s: string) => s.replace(INVISIBLE_G, (c) => (c === '\u00A0' ? ' ' : ''));

export const hasEdgeSpace = (v: string) => /^[ \t]|[ \t]$/.test(v);

// Spreadsheets run a cell starting with these as a formula. A plain negative or signed number is fine.
export const isFormulaRisk = (v: string) => /^[=+\-@\t\r]/.test(v) && !isNum(v) && !NULL_TOKENS.has(v.trim());

export type DateFamily = 'YYYY-MM-DD' | 'YYYY/MM/DD' | 'slash day-month' | 'DD-Mon-YYYY' | 'Mon D, YYYY';
const TIME = String.raw`(?:[ T]\d{1,2}:\d{2}(?::\d{2}(?:[.,]\d{1,9})?)?\s*(?:[AaPp][Mm])?\s*(?:Z|[+-]\d{2}:?\d{2})?)?`;
const FAMILIES: [RegExp, DateFamily][] = [
  [new RegExp(String.raw`^\d{4}-\d{1,2}-\d{1,2}${TIME}$`), 'YYYY-MM-DD'],
  [new RegExp(String.raw`^\d{4}/\d{1,2}/\d{1,2}${TIME}$`), 'YYYY/MM/DD'],
  [new RegExp(String.raw`^(\d{1,2})[/.](\d{1,2})[/.]\d{4}${TIME}$`), 'slash day-month'],
  [new RegExp(String.raw`^\d{1,2}[ -][A-Za-z]{3,9}[ -]\d{4}${TIME}$`), 'DD-Mon-YYYY'],
  [new RegExp(String.raw`^[A-Za-z]{3,9} \d{1,2},? \d{4}${TIME}$`), 'Mon D, YYYY'],
];

/** The written format of a date, or null. Slash dates also say which order the numbers prove. */
export function dateFamily(raw: string): { family: DateFamily; order?: 'DMY' | 'MDY' } | null {
  const v = raw.trim();
  if (v.length < 6 || v.length > 40) return null;
  for (const [re, family] of FAMILIES) {
    const m = re.exec(v);
    if (!m) continue;
    if (family !== 'slash day-month') return { family };
    const a = Number(m[1]), b = Number(m[2]);
    if (a > 31 || b > 31 || (a > 12 && b > 12)) return null;
    return { family, order: a > 12 ? 'DMY' : b > 12 ? 'MDY' : undefined };
  }
  return null;
}

export type ValueKind = 'number' | 'date' | 'boolean' | 'text';
export const kindOfValue = (v: string): ValueKind =>
  isNum(v) ? 'number' : dateFamily(v) ? 'date' : /^(true|false)$/i.test(v.trim()) ? 'boolean' : 'text';
