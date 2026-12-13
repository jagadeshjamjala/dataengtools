// Possibly sensitive columns, from the column name and value patterns. A hint for review, never a guarantee:
// detection is not exhaustive. Shared with the Data Masking Studio (Phase 20). Pure.

export type Category = 'email' | 'phone' | 'card number' | 'iban' | 'national id' | 'ip address' | 'date of birth' | 'name' | 'address' | 'credential' | 'postcode';

const NAME_HINTS: [RegExp, Category][] = [
  [/e[-_]?mail/i, 'email'],
  [/phone|mobile|\bcell\b|tel(ephone)?\b|msisdn/i, 'phone'],
  [/card[-_]?(no|num)|\bpan\b|credit[-_]?card|\bcc[-_]?num/i, 'card number'],
  [/iban|account[-_]?(no|num)|bank[-_]?acc/i, 'iban'],
  [/ssn|social[-_]?sec|national[-_]?id|passport|tax[-_]?id|\bnin\b|aadhaar|\bsin\b/i, 'national id'],
  [/\bip\b|ip[-_]?addr/i, 'ip address'],
  [/birth|\bdob\b/i, 'date of birth'],
  [/(first|last|full|given|family|sur)[-_]?name|^name$|customer[-_]?name/i, 'name'],
  [/address|street|addr\b/i, 'address'],
  [/zip|postcode|postal/i, 'postcode'],
  [/password|passwd|secret|token|api[-_]?key|private[-_]?key/i, 'credential'],
];

const luhn = (digits: string) => {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return sum % 10 === 0;
};

const VALUE_TESTS: [Category, (v: string) => boolean][] = [
  ['email', (v) => /^[^\s@]{1,64}@[^\s@]{1,255}\.[A-Za-z]{2,24}$/.test(v)],
  ['card number', (v) => { const d = v.replace(/[ -]/g, ''); return /^\d{13,19}$/.test(d) && luhn(d); }],
  ['iban', (v) => /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(v.replace(/ /g, ''))],
  ['national id', (v) => /^\d{3}-\d{2}-\d{4}$/.test(v)], // US SSN layout
  ['ip address', (v) => /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.test(v) && v.split('.').every((p) => Number(p) <= 255)],
  ['phone', (v) => /^\+?[\d ().-]{7,20}$/.test(v) && !/^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}$|^\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}$/.test(v) && (v.match(/\d/g)?.length ?? 0) >= 7 && (v.match(/\d/g)?.length ?? 0) <= 15 && /[ ()+.-]/.test(v)],
  ['credential', (v) => /^eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}$/.test(v) || /^(sk|pk|ghp|xox[bp])[-_][\w-]{16,}$/.test(v)],
];

export type Sensitive = { category: Category; by: 'name' | 'values' | 'name and values'; share?: number };

/** Column name hint and/or 30%+ of sampled non-null values matching one pattern. */
export function sensitiveColumn(name: string, values: string[]): Sensitive | null {
  const byName = NAME_HINTS.find(([re]) => re.test(name))?.[1];
  const sample = values.slice(0, 2000).map((v) => v.trim()).filter(Boolean);
  let best: [Category, number] | null = null;
  if (sample.length) {
    for (const [cat, test] of VALUE_TESTS) {
      const share = sample.filter(test).length / sample.length;
      if (share >= 0.3 && (!best || share > best[1])) best = [cat, share];
    }
  }
  if (byName && best && best[0] === byName) return { category: byName, by: 'name and values', share: best[1] };
  if (best) return { category: best[0], by: 'values', share: best[1] };
  if (byName) return { category: byName, by: 'name' };
  return null;
}
