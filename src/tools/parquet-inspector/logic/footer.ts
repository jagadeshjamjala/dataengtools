// Reads a Parquet file's footer only: the last bytes hold the metadata length and the PAR1 marker, then the metadata.
// A 10 GB file costs two small slices. Pure apart from the Blob-like `slice` it is given (mocked in tests).
// Field ids from parquet.thrift: https://github.com/apache/parquet-format/blob/master/src/main/thrift/parquet.thrift
import { bin, bool, list, num, readStruct, str, sub, ThriftError, type TStruct } from './thrift';

export type Sliceable = { size: number; slice(start: number, end: number): { arrayBuffer(): Promise<ArrayBuffer> } };

export const PHYSICAL = ['BOOLEAN', 'INT32', 'INT64', 'INT96', 'FLOAT', 'DOUBLE', 'BYTE_ARRAY', 'FIXED_LEN_BYTE_ARRAY'] as const;
export type Physical = (typeof PHYSICAL)[number];
export const CODEC = ['UNCOMPRESSED', 'SNAPPY', 'GZIP', 'LZO', 'BROTLI', 'LZ4', 'ZSTD', 'LZ4_RAW'] as const;
const ENCODING: Record<number, string> = { 0: 'PLAIN', 2: 'PLAIN_DICTIONARY', 3: 'RLE', 4: 'BIT_PACKED', 5: 'DELTA_BINARY_PACKED', 6: 'DELTA_LENGTH_BYTE_ARRAY', 7: 'DELTA_BYTE_ARRAY', 8: 'RLE_DICTIONARY', 9: 'BYTE_STREAM_SPLIT' };
const REPETITION = ['required', 'optional', 'repeated'] as const;
const CONVERTED = ['UTF8', 'MAP', 'MAP_KEY_VALUE', 'LIST', 'ENUM', 'DECIMAL', 'DATE', 'TIME_MILLIS', 'TIME_MICROS', 'TIMESTAMP_MILLIS', 'TIMESTAMP_MICROS',
  'UINT_8', 'UINT_16', 'UINT_32', 'UINT_64', 'INT_8', 'INT_16', 'INT_32', 'INT_64', 'JSON', 'BSON', 'INTERVAL'] as const;

export type Unit = 'MILLIS' | 'MICROS' | 'NANOS';
export type Logical =
  | { kind: 'STRING' | 'MAP' | 'LIST' | 'ENUM' | 'DATE' | 'JSON' | 'BSON' | 'UUID' | 'FLOAT16' | 'UNKNOWN' | 'VARIANT' | 'OTHER' }
  | { kind: 'DECIMAL'; precision: number; scale: number }
  | { kind: 'TIME' | 'TIMESTAMP'; utc: boolean; unit: Unit }
  | { kind: 'INTEGER'; bits: number; signed: boolean };

export type SchemaElement = {
  name: string;
  physical?: Physical;
  typeLength?: number;
  repetition?: (typeof REPETITION)[number];
  children: number;
  converted?: (typeof CONVERTED)[number];
  logical?: Logical;
};
export type Stats = { min?: Uint8Array; max?: Uint8Array; nulls?: number; distinct?: number };
export type Chunk = {
  path: string[];
  physical: Physical;
  codec: (typeof CODEC)[number] | 'UNKNOWN';
  encodings: string[];
  values: number;
  compressed: number;
  uncompressed: number;
  stats?: Stats;
};
export type RowGroup = { rows: number; uncompressed: number; compressed: number; columns: Chunk[] };
export type Footer = {
  version?: number;
  rows: number;
  schema: SchemaElement[]; // flat, depth first, as stored (the first is the root)
  rowGroups: RowGroup[];
  kv: { key: string; value?: string }[];
  createdBy?: string;
  footerBytes: number;
};

export class NotParquet extends Error {}

const UNITS: Unit[] = ['MILLIS', 'MICROS', 'NANOS'];
const unitOf = (s: TStruct | undefined): Unit => UNITS[[...(s?.keys() ?? [])][0] - 1] ?? 'MICROS';

function logical(s: TStruct | undefined): Logical | undefined {
  if (!s) return undefined;
  const [id] = [...s.keys()];
  const v = sub(s, id);
  switch (id) {
    case 1: return { kind: 'STRING' };
    case 2: return { kind: 'MAP' };
    case 3: return { kind: 'LIST' };
    case 4: return { kind: 'ENUM' };
    case 5: return { kind: 'DECIMAL', scale: num(v, 1) ?? 0, precision: num(v, 2) ?? 0 };
    case 6: return { kind: 'DATE' };
    case 7: case 8: return { kind: id === 7 ? 'TIME' : 'TIMESTAMP', utc: bool(v, 1) ?? false, unit: unitOf(sub(v, 2)) };
    case 10: return { kind: 'INTEGER', bits: num(v, 1) ?? 0, signed: bool(v, 2) ?? true };
    case 11: return { kind: 'UNKNOWN' };
    case 12: return { kind: 'JSON' };
    case 13: return { kind: 'BSON' };
    case 14: return { kind: 'UUID' };
    case 15: return { kind: 'FLOAT16' };
    case 16: return { kind: 'VARIANT' };
    default: return { kind: 'OTHER' };
  }
}

/** Files from older writers carry only the legacy converted type; read it as the logical type it stands for. */
function fromConverted(c: SchemaElement['converted'], precision = 0, scale = 0): Logical | undefined {
  if (!c) return undefined;
  if (c === 'UTF8') return { kind: 'STRING' };
  if (c === 'DECIMAL') return { kind: 'DECIMAL', precision, scale };
  if (c === 'TIMESTAMP_MILLIS' || c === 'TIMESTAMP_MICROS') return { kind: 'TIMESTAMP', utc: true, unit: c === 'TIMESTAMP_MILLIS' ? 'MILLIS' : 'MICROS' };
  if (c === 'TIME_MILLIS' || c === 'TIME_MICROS') return { kind: 'TIME', utc: true, unit: c === 'TIME_MILLIS' ? 'MILLIS' : 'MICROS' };
  const int = /^(U?)INT_(\d+)$/.exec(c);
  if (int) return { kind: 'INTEGER', bits: +int[2], signed: !int[1] };
  if (c === 'MAP_KEY_VALUE' || c === 'INTERVAL') return undefined;
  return { kind: c } as Logical;
}

function stats(s: TStruct | undefined, physical: Physical): Stats | undefined {
  if (!s) return undefined;
  // min_value / max_value (6 / 5) are the correct ones. The deprecated min / max (2 / 1) were written with signed byte
  // order, which is wrong for strings, so they are used only for numbers.
  const legacy = physical !== 'BYTE_ARRAY' && physical !== 'FIXED_LEN_BYTE_ARRAY';
  return {
    min: bin(s, 6) ?? (legacy ? bin(s, 2) : undefined),
    max: bin(s, 5) ?? (legacy ? bin(s, 1) : undefined),
    nulls: num(s, 3),
    distinct: num(s, 4),
  };
}

export function decodeFooter(bytes: Uint8Array): Footer {
  const fm = readStruct(bytes);
  const schema: SchemaElement[] = list(fm, 2).map((x) => {
    const s = x as TStruct;
    const t = num(s, 1), r = num(s, 3), c = num(s, 6);
    return {
      name: str(s, 4) ?? '',
      physical: t === undefined ? undefined : PHYSICAL[t],
      typeLength: num(s, 2),
      repetition: r === undefined ? undefined : REPETITION[r],
      children: num(s, 5) ?? 0,
      converted: c === undefined ? undefined : CONVERTED[c],
      logical: logical(sub(s, 10)) ?? fromConverted(c === undefined ? undefined : CONVERTED[c], num(s, 8), num(s, 7)),
    };
  });
  const rowGroups: RowGroup[] = list(fm, 4).map((x) => {
    const rg = x as TStruct;
    const columns = list(rg, 1).map((y): Chunk => {
      const md = sub(y as TStruct, 3);
      const physical = PHYSICAL[num(md, 1) ?? 0] ?? 'BYTE_ARRAY';
      return {
        path: list(md, 3).map((p) => (p instanceof Uint8Array ? new TextDecoder().decode(p) : '?')),
        physical,
        codec: CODEC[num(md, 4) ?? -1] ?? 'UNKNOWN',
        encodings: list(md, 2).map((e) => ENCODING[e as number] ?? `ENCODING_${e}`),
        values: num(md, 5) ?? 0,
        uncompressed: num(md, 6) ?? 0,
        compressed: num(md, 7) ?? 0,
        stats: stats(sub(md, 12), physical),
      };
    });
    return {
      rows: num(rg, 3) ?? 0,
      uncompressed: num(rg, 2) ?? columns.reduce((a, c) => a + c.uncompressed, 0),
      compressed: num(rg, 6) ?? columns.reduce((a, c) => a + c.compressed, 0),
      columns,
    };
  });
  return {
    version: num(fm, 1),
    rows: num(fm, 3) ?? 0,
    schema,
    rowGroups,
    kv: list(fm, 5).map((k) => ({ key: str(k as TStruct, 1) ?? '', value: str(k as TStruct, 2) })),
    createdBy: str(fm, 6),
    footerBytes: bytes.length,
  };
}

const TAIL = 64 * 1024; // one read usually holds the whole footer
const MAGIC = 'PAR1';
const ascii = (b: Uint8Array) => String.fromCharCode(...b);

/** Reads the footer with at most three small slices: the first 4 bytes, the tail, and (for a big footer) the rest of it. */
export async function readFooter(file: Sliceable): Promise<Footer> {
  if (file.size < 12) throw new NotParquet(file.size === 0 ? 'This file is empty.' : "This isn't a Parquet file (missing PAR1 marker).");
  const read = async (a: number, b: number) => new Uint8Array(await file.slice(a, b).arrayBuffer());
  const tailStart = Math.max(0, file.size - TAIL);
  const [head, tail] = await Promise.all([read(0, 4), read(tailStart, file.size)]);
  const end = ascii(tail.subarray(tail.length - 4));
  if (end === 'PARE') throw new NotParquet('This Parquet file has an encrypted footer, which this tool cannot read.');
  if (ascii(head) !== MAGIC || end !== MAGIC) throw new NotParquet("This isn't a Parquet file (missing PAR1 marker).");
  const len = new DataView(tail.buffer, tail.byteOffset + tail.length - 8, 4).getUint32(0, true);
  if (len > file.size - 12) throw new NotParquet('The footer length is larger than the file: the file is cut short or damaged.');
  const start = file.size - 8 - len;
  const meta = start >= tailStart ? tail.subarray(start - tailStart, tail.length - 8) : await read(start, file.size - 8);
  try {
    return decodeFooter(meta);
  } catch (e) {
    // A damaged footer can fail in many ways; every one is the same answer for the user.
    throw new NotParquet(`The footer can't be read${e instanceof ThriftError ? `: ${e.message}` : ': it is damaged.'}`);
  }
}
