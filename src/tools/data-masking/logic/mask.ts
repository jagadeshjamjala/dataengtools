// Applies a configuration to every file. Every masked value is a function of the secret, the column's mapping domain
// and the original value (shuffle: of the row number), so the same inputs always give the same output and equal
// originals in one domain match across files. NULL and empty cells stay as they are, except with "null" and "drop".
import type { Table } from '../../mismatch/logic/types';
import { base32, hex, u32, type Keyed } from './keyed';
import { isIsoDate, isNumber, type Category, type Method, type Profile } from './methods';

export type ColumnRule = { method: Method; domain: string; category?: Category; width?: number; pct?: number; days?: number };
export type Preserve = 'rows' | 'nulls' | 'duplicates' | 'keys' | 'foreign keys' | 'join counts' | 'types' | 'length' | 'distribution' | 'intervals' | 'order';
export type ColRef = { file: number; column: string };
export type Relationship = { child: ColRef; parent: ColRef };
export type Config = { profile: Profile | 'custom'; files: { name: string; columns: Record<string, ColumnRule> }[]; preserve: Preserve[]; relationships: Relationship[] };
export type Masked = { tables: Table[]; notes: string[] };

export const REDACTED = 'REDACTED';
export const DEFAULT = { pct: 5, days: 30 };
// Invented names and streets for synthetic replacement.
export const FIRST = ['Alex', 'Sam', 'Jordan', 'Taylor', 'Morgan', 'Casey', 'Riley', 'Jamie', 'Avery', 'Quinn', 'Rowan', 'Skyler', 'Parker', 'Reese', 'Dana', 'Robin', 'Emery', 'Hayden', 'Kendall', 'Sage', 'Blake', 'Drew', 'Elliot', 'Finley', 'Harper', 'Jesse', 'Lane', 'Marlow', 'Noel', 'Oakley', 'Peyton', 'Remy'];
export const LAST = ['Parker', 'Rivers', 'Stone', 'Brooks', 'Hayes', 'Lane', 'Ellis', 'Grant', 'Holt', 'Marsh', 'Nash', 'Pryor', 'Quill', 'Reed', 'Shaw', 'Tate', 'Vale', 'Wade', 'York', 'Ashby', 'Barlow', 'Crane', 'Dale', 'Frost', 'Gale', 'Hale', 'Irwin', 'Kemp', 'Lyle', 'Moss', 'North', 'Penn'];
export const STREETS = ['Maple Way', 'Cedar Lane', 'Harbor Road', 'Mill Street', 'Orchard Close', 'Station Road', 'Willow Drive', 'Quarry Lane'];

const empty = (v: string | null): v is null | '' => v === null || v === '';
const decimals = (v: string) => (v.includes('.') ? v.length - v.indexOf('.') - 1 : 0);

/** Width for numeric buckets when none is set: the power of ten below the largest absolute value (at least 1). */
export function autoWidth(values: (string | null)[]): number {
  let max = 0;
  for (const v of values) if (!empty(v) && isNumber(v)) max = Math.max(max, Math.abs(Number(v)));
  return max >= 1 ? 10 ** Math.floor(Math.log10(max)) : 1;
}

/** Days to shift dates in a domain: from −days to +days, never 0. */
export async function shiftDays(k: Keyed, domain: string, days: number): Promise<number> {
  const n = u32(await k('shift', domain, '')) % (2 * days);
  return n - days >= 0 ? n - days + 1 : n - days;
}

export function addDaysIso(v: string, days: number): string {
  const d = new Date(Date.UTC(+v.slice(0, 4), +v.slice(5, 7) - 1, +v.slice(8, 10) + days));
  return d.toISOString().slice(0, 10) + v.slice(10);
}

export async function mask(tables: Table[], config: Config, k: Keyed): Promise<Masked> {
  const notes: string[] = [];
  const rule = (f: number, c: string): ColumnRule => config.files[f]?.columns[c] ?? { method: 'keep', domain: c };
  const cols = (m: Method) => tables.flatMap((t, f) => t.columns.map((c, j) => ({ f, c, j })).filter((x) => rule(f, x.c).method === m));

  // Tokens: per domain, the shortest length (6, 8, … 50) at which no two different originals share a token.
  const tokenLen = new Map<string, number>();
  const byDomain = new Map<string, Set<string>>();
  for (const { f, c, j } of cols('token')) {
    const s = byDomain.get(rule(f, c).domain) ?? new Set<string>();
    for (const v of tables[f].data[j]) if (!empty(v)) s.add(v);
    byDomain.set(rule(f, c).domain, s);
  }
  for (const [domain, values] of byDomain) {
    const digests = await Promise.all([...values].map((v) => k('token', domain, v)));
    let len = 6;
    while (len < 50 && new Set(digests.map((d) => base32(d, len))).size < digests.length) len += 2;
    tokenLen.set(domain, len);
  }
  // Emails: numbered per domain in order of first appearance (files, then columns, then rows, as loaded).
  const emailNo = new Map<string, Map<string, number>>();
  for (const { f, c, j } of cols('email')) {
    const d = rule(f, c).domain, m = emailNo.get(d) ?? new Map<string, number>();
    for (const v of tables[f].data[j]) if (!empty(v) && !m.has(v)) m.set(v, m.size + 1);
    emailNo.set(d, m);
  }

  const out: Table[] = [];
  for (let f = 0; f < tables.length; f++) {
    const t = tables[f];
    const columns: string[] = [], data: (string | null)[][] = [];
    for (let j = 0; j < t.columns.length; j++) {
      const c = t.columns[j], r = rule(f, c), col = t.data[j];
      if (r.method === 'drop') continue;
      let bad = 0;
      const each = async (fn: (v: string) => Promise<string | null> | string | null) => {
        const res: (string | null)[] = [];
        for (const v of col) res.push(empty(v) ? v : await fn(v));
        return res;
      };
      let masked: (string | null)[];
      switch (r.method) {
        case 'keep': masked = [...col]; break;
        case 'redact': masked = await each(() => REDACTED); break;
        case 'partial': masked = await each((v) => (v.length <= 4 ? '*'.repeat(v.length) : '*'.repeat(v.length - 4) + v.slice(-4))); break;
        case 'synthetic': masked = await each(async (v) => {
          const d = await k('name', r.domain, v);
          if (r.category === 'address') return `${1 + (u32(d) % 999)} ${STREETS[u32(d, 4) % STREETS.length]}`;
          const first = FIRST[u32(d) % FIRST.length];
          return /\s/.test(v.trim()) ? `${first} ${LAST[u32(d, 4) % LAST.length]}` : first;
        }); break;
        case 'token': masked = await each(async (v) => `TOKEN_${base32(await k('token', r.domain, v), tokenLen.get(r.domain)!)}`); break;
        case 'hmac': masked = await each(async (v) => hex(await k('hash', r.domain, v))); break;
        case 'email': {
          const m = emailNo.get(r.domain)!, pad = Math.max(3, String(m.size).length);
          masked = await each((v) => `user${String(m.get(v)).padStart(pad, '0')}@example.com`);
          break;
        }
        case 'bucket': {
          const w = r.width && r.width >= 1 ? Math.floor(r.width) : autoWidth(col);
          masked = await each((v) => { if (!isNumber(v)) { bad++; return REDACTED; } const lo = Math.floor(Number(v) / w) * w; return `${lo}–${lo + w}`; });
          break;
        }
        case 'perturb': {
          const pct = r.pct ?? DEFAULT.pct;
          masked = await each(async (v) => {
            if (!isNumber(v)) { bad++; return REDACTED; }
            const u = u32(await k('noise', r.domain, v)) / 2 ** 32;
            return (Number(v) * (1 + ((2 * u - 1) * pct) / 100)).toFixed(decimals(v));
          });
          break;
        }
        case 'shift': {
          const days = await shiftDays(k, r.domain, r.days ?? DEFAULT.days);
          masked = await each((v) => { if (!isIsoDate(v)) { bad++; return REDACTED; } return addDaysIso(v, days); });
          break;
        }
        case 'generalize': masked = await each((v) => { if (!isIsoDate(v)) { bad++; return REDACTED; } return v.slice(0, 7); }); break;
        case 'shuffle': {
          const at = col.map((v, i) => (empty(v) ? -1 : i)).filter((i) => i >= 0);
          const keys = await Promise.all(at.map(async (i) => hex(await k('shuffle', r.domain, `${f}:${c}:${i}`))));
          const order = at.map((_, i) => i).sort((a, b) => (keys[a] < keys[b] ? -1 : keys[a] > keys[b] ? 1 : 0));
          masked = [...col];
          at.forEach((pos, i) => { masked[pos] = col[at[order[i]]]; });
          break;
        }
        case 'null': masked = col.map(() => null); break;
      }
      if (bad) notes.push(`${t.name}.${c}: ${bad} value${bad > 1 ? 's' : ''} not in the expected format, redacted.`);
      columns.push(c);
      data.push(masked);
    }
    out.push({ name: t.name, columns, data, rows: t.rows });
  }
  return { tables: out, notes };
}
