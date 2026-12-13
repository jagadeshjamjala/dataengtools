// JSON Schema → canonical schema. Local $refs are followed; anything it can't map becomes 'unknown', never a guess. Pure.
import { field, type Family, type Field, type Schema } from './model';

type S = Record<string, unknown>;
const isObj = (v: unknown): v is S => !!v && typeof v === 'object' && !Array.isArray(v);

export function parseJsonSchema(src: string): Schema {
  let root: unknown;
  try {
    root = JSON.parse(src);
  } catch {
    throw new Error('not valid JSON');
  }
  if (!isObj(root)) throw new Error('a JSON Schema must be an object');
  const notes: string[] = [];
  const resolve = (s: unknown, depth = 0): S => {
    if (!isObj(s)) return {};
    const ref = s.$ref;
    if (typeof ref !== 'string') return s;
    const m = /^#\/(definitions|\$defs)\/([^/]+)$/.exec(ref);
    const target = m && isObj(root) && isObj((root as S)[m[1]]) ? ((root as S)[m[1]] as S)[m[2]] : undefined;
    if (!target || depth > 10) {
      notes.push(`$ref ${ref} could not be followed: read as unknown.`);
      return {};
    }
    return resolve(target, depth + 1);
  };

  const top = resolve(root);
  const objectSchema = top.type === 'array' && isObj(top.items) ? resolve(top.items) : top;
  if (!isObj(objectSchema.properties)) throw new Error('no "properties" at the top (expected an object schema, or an array of objects)');
  const name = typeof top.title === 'string' ? top.title : 'schema';
  return { name, format: 'json-schema', fields: props(objectSchema, ''), notes };

  function props(s: S, parent: string): Field[] {
    const required = new Set(Array.isArray(s.required) ? s.required.filter((x): x is string => typeof x === 'string') : []);
    return Object.entries(s.properties as S).map(([name, raw], position) => {
      const path = parent ? `${parent}.${name}` : name;
      const f = one(resolve(raw), name, path, position);
      // Optional properties may be missing, which a reader sees as null.
      if (!required.has(name)) f.nullable = true;
      return f;
    });
  }

  function one(s: S, name: string, path: string, position: number): Field {
    let types = (Array.isArray(s.type) ? s.type : [s.type]).filter((t): t is string => typeof t === 'string');
    let nullable = types.includes('null');
    const alt = (Array.isArray(s.anyOf) ? s.anyOf : Array.isArray(s.oneOf) ? s.oneOf : null)?.map((x) => resolve(x));
    if (alt) {
      const nonNull = alt.filter((x) => x.type !== 'null');
      nullable = nonNull.length < alt.length;
      if (nonNull.length === 1) return { ...one(nonNull[0], name, path, position), nullable };
      return field({ name, path, family: 'unknown', originalType: 'anyOf/oneOf', position, nullable });
    }
    types = types.filter((t) => t !== 'null');
    const t = types.length === 1 ? types[0] : types.length ? 'mixed' : isObj(s.properties) ? 'object' : 'none';
    const fmt = typeof s.format === 'string' ? s.format : undefined;
    const original = fmt ? `${t} (${fmt})` : t;
    const base = { name, path, originalType: original, position, nullable, enumValues: Array.isArray(s.enum) ? s.enum.map(String) : undefined };
    const fam = (family: Family, extra: Partial<Field> = {}) => field({ ...base, family, ...extra });
    switch (t) {
      case 'integer': return fam('integer', { bits: fmt === 'int32' ? 32 : fmt === 'int64' ? 64 : undefined });
      case 'number': return fam('float', { bits: fmt === 'float' ? 32 : 64 });
      case 'boolean': return fam('boolean');
      case 'string':
        if (fmt === 'date') return fam('date');
        if (fmt === 'date-time') return fam('timestamp', { tz: true }); // RFC 3339 date-time carries an offset
        if (fmt === 'time') return fam('time');
        return fam('string', { length: typeof s.maxLength === 'number' ? s.maxLength : undefined });
      case 'object':
        return isObj(s.properties) ? fam('struct', { children: props(s, path) }) : fam('map');
      case 'array': {
        const item = one(resolve(s.items), 'element', `${path}[]`, 0);
        return fam('array', { children: [item] });
      }
      default:
        return fam('unknown');
    }
  }
}
