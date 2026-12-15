// Exact decimal sums: values become integers in units of 10^-scale (BigInt), so totals never round the way floats do
// past 2^53 (a 21-digit quantity) or at 0.1 + 0.2. Pure.
import { isNum } from '../../mismatch/logic/parse';

const MAX_SCALE = 12;
const MAX_EXP = 40; // "1e999999" would build a huge BigInt: such values count as not numbers

function parts(v: string) {
  const m = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(v.trim());
  if (!m || !isNum(v)) return null;
  const exp = Number(m[4] ?? 0);
  if (Math.abs(exp) > MAX_EXP) return null;
  const frac = m[3] ?? '';
  return { neg: m[1] === '-', digits: BigInt((m[2] || '0') + frac), shift: exp - frac.length }; // value = digits × 10^shift
}

/** Decimal places needed to hold v exactly (at most MAX_SCALE). */
export const decimalsOf = (v: string) => { const p = parts(v); return p ? Math.min(MAX_SCALE, Math.max(0, -p.shift)) : 0; };

/** v in units of 10^-scale; null when v is not a number. Digits past MAX_SCALE decimals are cut (shortcut: rare in measures). */
export function toUnits(v: string, scale: number): bigint | null {
  const p = parts(v);
  if (!p) return null;
  const s = p.shift + scale;
  const x = s >= 0 ? p.digits * 10n ** BigInt(s) : p.digits / 10n ** BigInt(-s);
  return p.neg ? -x : x;
}

/** Units back to a plain decimal string: "-1234.50". */
export function fromUnits(x: bigint, scale: number): string {
  const neg = x < 0n;
  const s = (neg ? -x : x).toString().padStart(scale + 1, '0');
  const int = s.slice(0, s.length - scale), frac = s.slice(s.length - scale);
  return `${neg ? '-' : ''}${int}${scale ? `.${frac}` : ''}`;
}

/** "-1234.50" → "-1,234.50" (thousands separators, digits untouched). */
export const groupDigits = (s: string) => s.replace(/^(-?)(\d+)/, (_, sign: string, int: string) => sign + int.replace(/\B(?=(\d{3})+(?!\d))/g, ','));
