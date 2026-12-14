// Masking methods, column categories and profiles. Pure (no crypto here: see keyed.ts and mask.ts).
import { sensitiveColumn, type Category as SensitiveCategory } from '../../data-quality/logic/sensitive';

export type Method =
  | 'keep' | 'redact' | 'partial' | 'synthetic' | 'token' | 'hmac' | 'email'
  | 'bucket' | 'perturb' | 'shift' | 'generalize' | 'shuffle' | 'null' | 'drop';

export type Category = SensitiveCategory | 'identifier' | 'free text' | 'date' | 'number' | 'other';
export type Family = 'number' | 'date' | 'text';

export const METHODS: { id: Method; label: string; example: string }[] = [
  { id: 'keep', label: 'Keep', example: 'unchanged' },
  { id: 'redact', label: 'Redact', example: 'REDACTED' },
  { id: 'partial', label: 'Partial mask', example: '*****6789 (last 4 kept)' },
  { id: 'synthetic', label: 'Synthetic replacement', example: 'John Smith → Alex Parker' },
  { id: 'token', label: 'Deterministic token', example: 'CUST101 → TOKEN_7KQ2MD' },
  { id: 'hmac', label: 'Keyed hash (HMAC-SHA-256)', example: '64 hex characters' },
  { id: 'email', label: 'Email replacement', example: 'user001@example.com' },
  { id: 'bucket', label: 'Numeric bucket', example: '97450 → 90000–100000' },
  { id: 'perturb', label: 'Numeric noise', example: '97450 → 95210 (±5% keyed noise)' },
  { id: 'shift', label: 'Date shift', example: '2026-01-15 → 2026-02-10 (one offset per domain)' },
  { id: 'generalize', label: 'Date to month', example: '2026-01-15 → 2026-01' },
  { id: 'shuffle', label: 'Shuffle', example: 'values moved between rows' },
  { id: 'null', label: 'Set to NULL', example: 'NULL' },
  { id: 'drop', label: 'Drop column', example: 'column removed' },
];
export const METHOD_LABEL = Object.fromEntries(METHODS.map((m) => [m.id, m.label])) as Record<Method, string>;

// What each method keeps. "maps" = equal originals give equal masked values and different ones stay different
// (keys, duplicates and joins survive); "rows" = each value stays on its row.
type Props = { maps: boolean; rows: boolean; nulls: boolean; length: boolean; order: boolean; distribution: boolean; types: Family[] };
export const PROPS: Record<Method, Props> = {
  keep: { maps: true, rows: true, nulls: true, length: true, order: true, distribution: true, types: ['number', 'date', 'text'] },
  redact: { maps: false, rows: true, nulls: true, length: false, order: false, distribution: false, types: ['text'] },
  partial: { maps: false, rows: true, nulls: true, length: true, order: false, distribution: false, types: ['text'] },
  synthetic: { maps: false, rows: true, nulls: true, length: false, order: false, distribution: false, types: ['text'] },
  token: { maps: true, rows: true, nulls: true, length: false, order: false, distribution: false, types: ['text'] },
  hmac: { maps: true, rows: true, nulls: true, length: false, order: false, distribution: false, types: ['text'] },
  email: { maps: true, rows: true, nulls: true, length: false, order: false, distribution: false, types: ['text'] },
  bucket: { maps: false, rows: true, nulls: true, length: false, order: false, distribution: false, types: ['text'] },
  perturb: { maps: false, rows: true, nulls: true, length: false, order: false, distribution: false, types: ['number'] },
  shift: { maps: true, rows: true, nulls: true, length: true, order: true, distribution: false, types: ['date'] },
  generalize: { maps: false, rows: true, nulls: true, length: false, order: false, distribution: false, types: ['text'] },
  shuffle: { maps: true, rows: false, nulls: true, length: false, order: false, distribution: true, types: ['number', 'date', 'text'] },
  null: { maps: false, rows: true, nulls: false, length: false, order: false, distribution: false, types: ['number', 'date', 'text'] },
  drop: { maps: false, rows: false, nulls: false, length: false, order: false, distribution: false, types: [] },
};

/** Methods that only make sense for one family; the rest work on any text. */
export const FOR_FAMILY: Partial<Record<Method, Family[]>> = { bucket: ['number'], perturb: ['number'], shift: ['date'], generalize: ['date'] };

const ISO_DATE = /^\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:?\d{2})?)?$/;
export const isNumber = (v: string) => /^-?\d+(\.\d+)?$/.test(v);
export const isIsoDate = (v: string) => ISO_DATE.test(v) && !Number.isNaN(Date.UTC(+v.slice(0, 4), +v.slice(5, 7) - 1, +v.slice(8, 10)));

export function familyOf(values: (string | null)[]): Family {
  const vs = values.filter((v): v is string => v !== null && v !== '');
  if (!vs.length) return 'text';
  if (vs.every(isNumber)) return 'number';
  if (vs.every(isIsoDate)) return 'date';
  return 'text';
}

const ID_NAME = /(^|[_\s-])(id|key|code|uuid|guid|ref|number|no)$|[a-z]Id$|^id$/i;
const TEXT_NAME = /comment|note|description|message|remark|body|free[-_]?text|feedback|reason/i;

/** What a column holds, from its name and values. A hint for review, never complete. */
export function categorize(name: string, values: (string | null)[], family: Family): Category {
  const vs = values.filter((v): v is string => v !== null && v !== '');
  const s = sensitiveColumn(name, vs);
  if (s) return s.category;
  if (ID_NAME.test(name)) return 'identifier';
  const sample = vs.slice(0, 500);
  if (family === 'text' && (TEXT_NAME.test(name) || (sample.length && sample.filter((v) => v.length > 40 && v.includes(' ')).length / sample.length > 0.3))) return 'free text';
  return family === 'date' ? 'date' : family === 'number' ? 'number' : 'other';
}

export type Profile = 'debugging' | 'development' | 'demo' | 'analytics' | 'maximum';
export const PROFILES: { id: Profile; label: string; about: string }[] = [
  { id: 'debugging', label: 'Debugging', about: 'Keep keys, joins, NULLs, dates and numbers; replace what identifies people.' },
  { id: 'development', label: 'Development', about: 'Realistic-looking values for test environments; dates of birth shifted.' },
  { id: 'demo', label: 'Demo', about: 'Synthetic people, tokens for keys, noisy numbers and shifted dates.' },
  { id: 'analytics', label: 'Analytics', about: 'Keyed hashes for keys, personal columns dropped, numbers kept.' },
  { id: 'maximum', label: 'Maximum redaction', about: 'Everything sensitive redacted or dropped; keys tokenized so files still join.' },
];

// Starting points per category, to be reviewed column by column.
const BY_PROFILE: Record<Profile, Record<Category, Method>> = {
  debugging: { identifier: 'token', name: 'synthetic', email: 'email', phone: 'partial', 'card number': 'partial', iban: 'partial', 'national id': 'hmac', 'ip address': 'token', 'date of birth': 'generalize', address: 'redact', postcode: 'redact', credential: 'redact', 'free text': 'redact', date: 'keep', number: 'keep', other: 'keep' },
  development: { identifier: 'token', name: 'synthetic', email: 'email', phone: 'partial', 'card number': 'partial', iban: 'partial', 'national id': 'redact', 'ip address': 'token', 'date of birth': 'shift', address: 'synthetic', postcode: 'redact', credential: 'redact', 'free text': 'redact', date: 'keep', number: 'keep', other: 'keep' },
  demo: { identifier: 'token', name: 'synthetic', email: 'email', phone: 'partial', 'card number': 'partial', iban: 'redact', 'national id': 'redact', 'ip address': 'token', 'date of birth': 'shift', address: 'synthetic', postcode: 'redact', credential: 'redact', 'free text': 'redact', date: 'shift', number: 'perturb', other: 'keep' },
  analytics: { identifier: 'hmac', name: 'drop', email: 'drop', phone: 'drop', 'card number': 'drop', iban: 'drop', 'national id': 'drop', 'ip address': 'drop', 'date of birth': 'generalize', address: 'drop', postcode: 'drop', credential: 'drop', 'free text': 'drop', date: 'keep', number: 'keep', other: 'keep' },
  maximum: { identifier: 'token', name: 'redact', email: 'redact', phone: 'redact', 'card number': 'redact', iban: 'redact', 'national id': 'redact', 'ip address': 'redact', 'date of birth': 'redact', address: 'redact', postcode: 'redact', credential: 'drop', 'free text': 'drop', date: 'generalize', number: 'bucket', other: 'keep' },
};

export function methodFor(profile: Profile, category: Category, family: Family): Method {
  const m = BY_PROFILE[profile][category];
  // A method meant for another family (e.g. a date method on text) falls back to redaction.
  const fam = FOR_FAMILY[m];
  return fam && !fam.includes(family) ? 'redact' : m;
}

export const SENSITIVE = (c: Category) => !['date', 'number', 'other'].includes(c);
