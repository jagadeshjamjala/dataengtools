// Dialect detection: delimiter by consistency over the first records, header by content. Pure.
import { isNum } from '../../mismatch/logic/parse';
import { scan, type Dialect } from './scan';
import { dateFamily } from './values';

export const DELIMITERS = [',', '\t', ';', '|'] as const;
export const DELIMITER_NAME: Record<string, string> = { ',': 'comma', '\t': 'tab', ';': 'semicolon', '|': 'pipe' };

const SAMPLE = 65536;

/** The candidate whose most common field count (2+) covers the largest share of the first 100 records. */
export function sniffDelimiter(text: string, quote: string): string {
  const sample = text.slice(0, SAMPLE);
  let best = ',';
  let bestScore = 0;
  for (const delimiter of DELIMITERS) {
    const counts: number[] = [];
    scan(sample, { delimiter, quote, escape: '"' }, (r) => {
      if (!(r.fields.length === 1 && r.fields[0] === '')) counts.push(r.fields.length);
      return counts.length < 100;
    });
    if (text.length > SAMPLE && counts.length > 1) counts.pop(); // the sample may cut the last record
    const freq = new Map<number, number>();
    for (const c of counts) freq.set(c, (freq.get(c) ?? 0) + 1);
    let mode = 0, f = 0;
    for (const [c, k] of freq) if (k > f || (k === f && c > mode)) [mode, f] = [c, k];
    if (mode < 2) continue;
    const score = f / counts.length + mode / 1e4; // consistency first, then more columns
    if (score > bestScore) [best, bestScore] = [delimiter, score];
  }
  return best;
}

/** A first record with no number or date in it is taken as a header. */
export const looksLikeHeader = (first: string[]) =>
  first.some((v) => v.trim() !== '') && !first.some((v) => isNum(v) || dateFamily(v) !== null);

export type DialectChoice = { delimiter: string | 'auto'; quote: '"' | "'"; escape: '"' | '\\' };
export const resolveDialect = (text: string, c: DialectChoice): Dialect => ({
  delimiter: c.delimiter === 'auto' ? sniffDelimiter(text, c.quote) : c.delimiter,
  quote: c.quote,
  escape: c.escape,
});
