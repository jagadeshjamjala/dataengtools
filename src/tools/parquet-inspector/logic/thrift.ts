// A Thrift compact-protocol reader, just enough for Parquet's footer (FileMetaData). Pure.
// Spec: https://github.com/apache/thrift/blob/master/doc/specs/thrift-compact-protocol.md
// Every read is bounds-checked: a hostile footer throws ThriftError, never reads past the buffer or loops forever.

export type TValue = boolean | number | Uint8Array | TValue[] | TStruct | Map<TValue, TValue>;
/** A struct as field id → value, so unknown (newer) fields are skipped, not misread. */
export type TStruct = Map<number, TValue>;

export class ThriftError extends Error {}
const MAX_DEPTH = 64;

export function readStruct(bytes: Uint8Array): TStruct {
  let pos = 0;
  const byte = () => {
    if (pos >= bytes.length) throw new ThriftError('The footer ends early.');
    return bytes[pos++];
  };
  // Varints as a JS number: exact up to 2^53 (row counts and byte sizes stay far below that).
  const varint = () => {
    let v = 0, mul = 1;
    for (let i = 0; i < 10; i++) {
      const b = byte();
      v += (b & 0x7f) * mul;
      if (!(b & 0x80)) return v;
      mul *= 128;
    }
    throw new ThriftError('A number in the footer is malformed.');
  };
  const zigzag = () => { const v = varint(); return v % 2 ? -(v + 1) / 2 : v / 2; };
  const binary = () => {
    const n = varint();
    if (n > bytes.length - pos) throw new ThriftError('A value in the footer runs past its end.');
    const out = bytes.subarray(pos, pos + n);
    pos += n;
    return out;
  };

  const value = (type: number, depth: number): TValue => {
    if (depth > MAX_DEPTH) throw new ThriftError('The footer is nested too deeply.');
    switch (type) {
      case 1: return true;
      case 2: return false;
      case 3: { const b = byte(); return b > 127 ? b - 256 : b; }
      case 4: case 5: case 6: return zigzag();
      case 7: {
        if (pos + 8 > bytes.length) throw new ThriftError('The footer ends early.');
        const d = new DataView(bytes.buffer, bytes.byteOffset + pos, 8).getFloat64(0, true);
        pos += 8;
        return d;
      }
      case 8: return binary();
      case 9: case 10: {
        const h = byte();
        const size = h >> 4 === 15 ? varint() : h >> 4;
        const et = h & 15;
        if (size > bytes.length - pos) throw new ThriftError('A list in the footer is longer than the footer.');
        const out: TValue[] = [];
        for (let i = 0; i < size; i++) out.push(et === 1 || et === 2 ? byte() === 1 : value(et, depth + 1));
        return out;
      }
      case 11: {
        const size = varint();
        const m = new Map<TValue, TValue>();
        if (!size) return m;
        if (size > bytes.length - pos) throw new ThriftError('A map in the footer is longer than the footer.');
        const kv = byte();
        for (let i = 0; i < size; i++) m.set(value(kv >> 4, depth + 1), value(kv & 15, depth + 1));
        return m;
      }
      case 12: return struct(depth + 1);
      default: throw new ThriftError(`Unknown field type ${type} in the footer.`);
    }
  };

  const struct = (depth: number): TStruct => {
    const s: TStruct = new Map();
    let last = 0;
    for (;;) {
      const h = byte();
      if (h === 0) return s;
      const delta = h >> 4;
      const id = delta ? last + delta : zigzag();
      s.set(id, value(h & 15, depth));
      last = id;
    }
  };

  return struct(0);
}

// Typed getters for the decoded maps. Each checks the shape, so a damaged footer gives undefined, not a TypeError.
const get = (s: unknown, id: number): TValue | undefined => (s instanceof Map ? (s as TStruct).get(id) : undefined);
export const num = (s: unknown, id: number): number | undefined => { const v = get(s, id); return typeof v === 'number' ? v : undefined; };
export const bool = (s: unknown, id: number): boolean | undefined => { const v = get(s, id); return typeof v === 'boolean' ? v : undefined; };
export const bin = (s: unknown, id: number): Uint8Array | undefined => { const v = get(s, id); return v instanceof Uint8Array ? v : undefined; };
export const str = (s: unknown, id: number): string | undefined => { const b = bin(s, id); return b && new TextDecoder().decode(b); };
export const sub = (s: unknown, id: number): TStruct | undefined => { const v = get(s, id); return v instanceof Map ? (v as TStruct) : undefined; };
export const list = (s: unknown, id: number): TValue[] => { const v = get(s, id); return Array.isArray(v) ? v : []; };
