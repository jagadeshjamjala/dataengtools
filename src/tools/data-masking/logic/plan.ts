// Column facts, a suggested configuration for a profile (methods, mapping domains, relationships), and the check that
// runs before masking: which chosen preservations the chosen methods can't keep. Pure.
import type { Table } from '../../mismatch/logic/types';
import type { ColRef, ColumnRule, Config, Preserve, Relationship } from './mask';
import { categorize, familyOf, FOR_FAMILY, methodFor, PROPS, type Category, type Family, type Method, type Profile } from './methods';

export type ColumnInfo = { file: number; column: string; family: Family; category: Category; unique: boolean; nonNull: number; distinct: number };

export function columnInfo(tables: Table[]): ColumnInfo[] {
  return tables.flatMap((t, file) => t.columns.map((column, j) => {
    const vs = t.data[j].filter((v): v is string => v !== null && v !== '');
    const distinct = new Set(vs).size;
    const family = familyOf(t.data[j]);
    return { file, column, family, category: categorize(column, t.data[j], family), unique: vs.length > 1 && distinct === vs.length, nonNull: vs.length, distinct };
  }));
}

export const PRESERVE: { id: Preserve; label: string }[] = [
  { id: 'rows', label: 'Row count' },
  { id: 'nulls', label: 'NULL positions' },
  { id: 'duplicates', label: 'Duplicate values' },
  { id: 'keys', label: 'Key uniqueness' },
  { id: 'foreign keys', label: 'Foreign keys (no new orphans)' },
  { id: 'join counts', label: 'Join cardinality' },
  { id: 'types', label: 'Data types' },
  { id: 'length', label: 'String length' },
  { id: 'distribution', label: 'Numeric distributions' },
  { id: 'intervals', label: 'Date intervals' },
  { id: 'order', label: 'Sort order' },
];
export const DEFAULT_PRESERVE: Preserve[] = ['rows', 'nulls', 'keys', 'foreign keys', 'join counts'];

const GENERIC = /^(id|key|code|name|value|date|type|status)$/i;
/** Default mapping domain: the column name, so same-named columns in different files map alike; generic names stay per file. */
export const defaultDomain = (tables: Table[], file: number, column: string, family: Family) =>
  family === 'date' ? 'dates' : GENERIC.test(column) ? `${tables[file].name}.${column}` : column.toLowerCase();

/**
 * Relationships: an identifier column whose values are mostly (≥ 80%) found in a unique identifier column of another
 * file. A suggestion to review, not a proof.
 */
export function suggestRelationships(tables: Table[], info: ColumnInfo[]): Relationship[] {
  const ids = info.filter((c) => c.category === 'identifier' && c.nonNull > 0);
  const values = (c: ColRef) => new Set(tables[c.file].data[tables[c.file].columns.indexOf(c.column)].filter((v): v is string => v !== null && v !== ''));
  const out: Relationship[] = [];
  for (const parent of ids.filter((c) => c.unique)) {
    const pv = values(parent);
    for (const child of ids) {
      if (child.file === parent.file) continue;
      const cv = values(child);
      let hit = 0;
      for (const v of cv) if (pv.has(v)) hit++;
      if (cv.size && hit / cv.size >= 0.8) out.push({ child: { file: child.file, column: child.column }, parent: { file: parent.file, column: parent.column } });
    }
  }
  return out;
}

export function suggest(tables: Table[], info: ColumnInfo[], profile: Profile, preserve: Preserve[] = DEFAULT_PRESERVE): Config {
  const relationships = suggestRelationships(tables, info);
  const files = tables.map((t, f) => ({
    name: t.name,
    columns: Object.fromEntries(info.filter((c) => c.file === f).map((c) => [c.column, { method: methodFor(profile, c.category, c.family), domain: defaultDomain(tables, f, c.column, c.family), category: c.category } as ColumnRule])),
  }));
  // Related columns share the parent's domain and method, so a key maps the same way on both sides.
  for (const r of relationships) {
    const p = files[r.parent.file].columns[r.parent.column];
    files[r.child.file].columns[r.child.column] = { ...files[r.child.file].columns[r.child.column], method: p.method, domain: p.domain };
  }
  return { profile, files, preserve, relationships };
}

export type Conflict = { preserve: Preserve; where: string; why: string };

/** Chosen preservations the chosen methods can't keep, found before anything is masked. */
export function conflicts(config: Config, info: ColumnInfo[], tables: Table[]): Conflict[] {
  const out: Conflict[] = [];
  const on = new Set(config.preserve);
  const rule = (c: ColRef) => config.files[c.file]?.columns[c.column];
  const where = (c: ColRef) => `${tables[c.file].name}.${c.column}`;
  const add = (p: Preserve, c: ColRef, why: string) => on.has(p) && out.push({ preserve: p, where: where(c), why });
  for (const c of info) {
    const r = rule(c);
    if (!r) continue;
    const p = PROPS[r.method];
    const fam = FOR_FAMILY[r.method];
    if (fam && !fam.includes(c.family) && c.nonNull) out.push({ preserve: 'types', where: where(c), why: `${r.method} works on ${fam.join('/')} columns; this one holds ${c.family} values (they would be redacted).` });
    if (r.method === 'drop') continue;
    if (c.unique && c.category === 'identifier' && !p.maps) add('keys', c, `values are unique now; ${r.method} can make two of them equal.`);
    if (!p.maps && c.distinct < c.nonNull && c.distinct > 1) add('duplicates', c, `${r.method} can merge different values, changing how often each repeats.`);
    if (!p.nulls && c.nonNull) add('nulls', c, `${r.method} turns every value into NULL.`);
    if (!p.types.includes(c.family) && c.nonNull) add('types', c, `${r.method} turns ${c.family} values into text.`);
    if (!p.length && c.nonNull && c.family === 'text') add('length', c, `${r.method} changes value lengths.`);
    if (c.family === 'number' && !p.distribution && r.method !== 'perturb' && c.nonNull) add('distribution', c, `${r.method} doesn't keep numbers.`);
    if (r.method === 'perturb') add('distribution', c, 'noise moves every value by up to ±' + (r.pct ?? 5) + '%: the shape stays close, not equal.');
    if ((c.family === 'number' || c.family === 'date') && !p.order && c.nonNull) add('order', c, `${r.method} doesn't keep the order of values.`);
  }
  // Dates in one file move together only when they share a domain (one shift) and are kept or shifted.
  for (let f = 0; f < tables.length; f++) {
    const dates = info.filter((c) => c.file === f && c.family === 'date' && c.nonNull && rule(c)?.method !== 'drop');
    if (dates.length < 2) continue;
    const ok = dates.every((c) => rule(c)!.method === 'keep') || (dates.every((c) => rule(c)!.method === 'shift') && new Set(dates.map((c) => rule(c)!.domain)).size === 1);
    if (!ok) add('intervals', { file: f, column: dates.map((c) => c.column).join(', ') }, 'intervals between these dates hold only if all are kept, or all shifted in one domain.');
  }
  for (const rel of config.relationships) {
    const a = rule(rel.child), b = rule(rel.parent);
    if (!a || !b) continue;
    const same = a.method === b.method && a.domain === b.domain && PROPS[a.method].maps && PROPS[a.method].rows && a.method !== 'shuffle';
    const why = !same ? `${where(rel.child)} → ${where(rel.parent)}: both sides need the same keyed method (keep, token, hmac, email or shift) and the same domain.` : '';
    if (!same) { add('foreign keys', rel.child, why); add('join counts', rel.child, why); }
  }
  return out;
}

export const METHOD_OK = (m: Method, family: Family) => !FOR_FAMILY[m] || FOR_FAMILY[m]!.includes(family);
