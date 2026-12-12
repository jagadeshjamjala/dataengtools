import type { TypeMismatch } from './profile';

const KIND = { number: 'numbers', date: 'dates', boolean: 'true/false', text: 'text', empty: 'empty' } as const;

/** "amount: every value in A is numbers; in B, 3 of 60 values are not (sample values are shown separately)." Counts only. */
export function typeSentence(t: TypeMismatch): string {
  const name = t.a === t.b ? t.a : `${t.a} / ${t.b}`;
  const [fit, other] = t.side === 'B' ? ['A', t.kindA] : ['B', t.kindB];
  return t.count
    ? `${name} has different types: ${KIND[t.kindA]} in A, ${KIND[t.kindB]} in B. In ${t.side}, ${t.count.toLocaleString()} of ${t.of.toLocaleString()} values are not ${KIND[other]}, unlike ${fit}.`
    : `${name} has different types: ${KIND[t.kindA]} in A, ${KIND[t.kindB]} in B.`;
}
