// What the footer says, made readable: the schema tree, per-column totals, statistics as values, and findings. Pure.
import type { Chunk, Footer, Logical, SchemaElement } from './footer';

const MB = 1024 * 1024;
/** Guidance, not rules: tune here. */
export const THRESHOLDS = {
  smallFile: 32 * MB, // PQ01
  smallRowGroup: 16 * MB, // PQ02, average uncompressed
  hugeRowGroup: 1024 * MB, // PQ03, uncompressed
  pruningMinRowGroups: 3, // PQ09 is evaluated only with at least this many row groups
  pruningOverlap: 0.5, // PQ09: share of row-group pairs whose min/max ranges overlap
  sparse: 0.05,
};
export const MONEY = /amount|price|balance|_amt\b|^amt_/i; // PQ11

export type Field = { name: string; path: string[]; el: SchemaElement; children: Field[] };

/** The flat schema list as a tree (the root's children). */
export function schemaTree(f: Footer): Field[] {
  let i = 1;
  const read = (n: number, parent: string[]): Field[] => {
    const out: Field[] = [];
    for (let k = 0; k < n && i < f.schema.length; k++) {
      const el = f.schema[i++];
      const path = [...parent, el.name];
      out.push({ name: el.name, path, el, children: read(el.children, path) });
    }
    return out;
  };
  return read(f.schema[0]?.children ?? 0, []);
}

export const leaves = (fields: Field[]): Field[] => fields.flatMap((x) => (x.children.length ? leaves(x.children) : [x]));

/** A type as a person reads it: DECIMAL(12,2), TIMESTAMP(MICROS, UTC), STRING, INT64, group LIST… */
export function typeText(el: SchemaElement): string {
  const l = el.logical;
  if (l) {
    if (l.kind === 'DECIMAL') return `DECIMAL(${l.precision},${l.scale})`;
    if (l.kind === 'TIMESTAMP' || l.kind === 'TIME') return `${l.kind}(${l.unit}, ${l.utc ? 'UTC' : 'not UTC-adjusted'})`;
    if (l.kind === 'INTEGER') return `${l.signed ? 'INT' : 'UINT'}${l.bits}`;
    if (!el.physical) return `group ${l.kind}`;
    return `${l.kind} (${el.physical})`;
  }
  if (el.converted) return `${el.converted} (${el.physical ?? 'group'})`;
  return el.physical ? (el.physical === 'FIXED_LEN_BYTE_ARRAY' ? `FIXED_LEN_BYTE_ARRAY(${el.typeLength})` : el.physical) : 'group';
}

export const unsigned = (el: SchemaElement) => el.logical?.kind === 'INTEGER' && !el.logical.signed;
const decimalOf = (el: SchemaElement) => (el.logical?.kind === 'DECIMAL' ? el.logical : undefined);

// ---- statistics as values ----

const be = (b: Uint8Array) => { // big-endian two's complement
  let v = 0n;
  for (const x of b) v = (v << 8n) | BigInt(x);
  return b.length && b[0] & 0x80 ? v - (1n << BigInt(8 * b.length)) : v;
};
const scaled = (v: bigint, scale: number) => {
  if (!scale) return v.toString();
  const neg = v < 0n, s = (neg ? -v : v).toString().padStart(scale + 1, '0');
  return `${neg ? '-' : ''}${s.slice(0, -scale)}.${s.slice(-scale)}`;
};
const iso = (ms: bigint, extra = '') => {
  const d = new Date(Number(ms));
  if (Number.isNaN(d.getTime())) return `${ms} ms`;
  const s = d.toISOString();
  return extra ? s.replace('Z', `${extra}Z`) : s.replace('.000Z', 'Z');
};
/** Timestamp in `unit` since the epoch, floored (so pre-1970 values are right), with sub-millisecond digits kept. */
const fromUnit = (v: bigint, unit: string) => {
  const per = unit === 'MILLIS' ? 1n : unit === 'MICROS' ? 1000n : 1_000_000n;
  const r = ((v % per) + per) % per;
  return iso((v - r) / per, r ? String(r).padStart(per === 1000n ? 3 : 6, '0') : '');
};
const UTF8 = new TextDecoder('utf-8', { fatal: false });

export type StatValue = { text: string; key: number | bigint | string };

/** A min or max as a readable value and a comparable key, or undefined when it can't be read. */
export function statValue(b: Uint8Array | undefined, el: SchemaElement): StatValue | undefined {
  if (!b) return undefined;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const l: Logical | undefined = el.logical;
  const dec = decimalOf(el);
  const scale = dec?.scale ?? 0;
  try {
    switch (el.physical) {
      case 'BOOLEAN': return { text: String(!!b[0]), key: b[0] };
      case 'INT32': {
        if (b.length < 4) return undefined;
        const v = unsigned(el) ? dv.getUint32(0, true) : dv.getInt32(0, true);
        if (l?.kind === 'DATE') return { text: new Date(v * 86_400_000).toISOString().slice(0, 10), key: v };
        if (dec) return { text: scaled(BigInt(v), scale), key: v };
        return { text: String(v), key: v };
      }
      case 'INT64': {
        if (b.length < 8) return undefined;
        const v = unsigned(el) ? dv.getBigUint64(0, true) : dv.getBigInt64(0, true);
        if (l?.kind === 'TIMESTAMP') return { text: fromUnit(v, l.unit), key: v };
        if (dec) return { text: scaled(v, scale), key: v };
        return { text: v.toString(), key: v };
      }
      case 'INT96': {
        if (b.length < 12) return undefined;
        const nanos = dv.getBigInt64(0, true), julian = dv.getInt32(8, true);
        const v = (BigInt(julian - 2_440_588) * 86_400_000_000_000n) + nanos;
        return { text: fromUnit(v, 'NANOS'), key: v };
      }
      case 'FLOAT': return b.length < 4 ? undefined : { text: String(dv.getFloat32(0, true)), key: dv.getFloat32(0, true) };
      case 'DOUBLE': return b.length < 8 ? undefined : { text: String(dv.getFloat64(0, true)), key: dv.getFloat64(0, true) };
      case 'BYTE_ARRAY': case 'FIXED_LEN_BYTE_ARRAY': {
        if (dec) { const v = be(b); return { text: scaled(v, scale), key: v }; }
        if (l?.kind === 'STRING' || l?.kind === 'ENUM' || l?.kind === 'JSON') {
          const s = UTF8.decode(b);
          return { text: s.length > 60 ? `${s.slice(0, 57)}…` : s, key: s };
        }
        const hex = [...b.subarray(0, 16)].map((x) => x.toString(16).padStart(2, '0')).join('');
        return { text: `0x${hex}${b.length > 16 ? '…' : ''}`, key: hex };
      }
    }
  } catch { /* an unreadable value is shown as missing */ }
  return undefined;
}

// ---- per column ----

export type ColumnSummary = {
  path: string[];
  el: SchemaElement;
  compressed: number;
  uncompressed: number;
  share: number; // of all column data (compressed)
  ratio: number; // uncompressed / compressed
  codecs: string[];
  encodings: string[];
  nulls?: number; // when every row group records it
  distinct?: number; // only when there is one row group (per-group counts can't be added)
  min?: string;
  max?: string;
  hasStats: boolean; // every row group has min and max
  chunks: Chunk[];
};

export function columns(f: Footer): ColumnSummary[] {
  const fields = leaves(schemaTree(f));
  const total = f.rowGroups.reduce((a, rg) => a + rg.columns.reduce((b, c) => b + c.compressed, 0), 0) || 1;
  return fields.map((field) => {
    const key = field.path.join('\u0000');
    const chunks = f.rowGroups.map((rg) => rg.columns.find((c) => c.path.join('\u0000') === key)).filter((c): c is Chunk => !!c);
    const compressed = chunks.reduce((a, c) => a + c.compressed, 0);
    const uncompressed = chunks.reduce((a, c) => a + c.uncompressed, 0);
    const allNulls = chunks.every((c) => c.stats?.nulls !== undefined);
    const mins = chunks.map((c) => statValue(c.stats?.min, field.el));
    const maxs = chunks.map((c) => statValue(c.stats?.max, field.el));
    const hasStats = chunks.length > 0 && mins.every(Boolean) && maxs.every(Boolean);
    const lo = mins.filter((v): v is StatValue => !!v).reduce<StatValue | undefined>((m, v) => (!m || v.key < m.key ? v : m), undefined);
    const hi = maxs.filter((v): v is StatValue => !!v).reduce<StatValue | undefined>((m, v) => (!m || v.key > m.key ? v : m), undefined);
    return {
      path: field.path,
      el: field.el,
      compressed,
      uncompressed,
      share: compressed / total,
      ratio: compressed ? uncompressed / compressed : 0,
      codecs: [...new Set(chunks.map((c) => c.codec))],
      encodings: [...new Set(chunks.flatMap((c) => c.encodings))],
      nulls: allNulls && chunks.length ? chunks.reduce((a, c) => a + (c.stats!.nulls ?? 0), 0) : undefined,
      distinct: chunks.length === 1 ? chunks[0].stats?.distinct : undefined,
      min: lo?.text,
      max: hi?.text,
      hasStats,
      chunks,
    };
  });
}

// ---- findings ----

export type FindingId = 'PQ01' | 'PQ02' | 'PQ03' | 'PQ04' | 'PQ05' | 'PQ06' | 'PQ07' | 'PQ08' | 'PQ09' | 'PQ10' | 'PQ11' | 'PQ12';
export type Finding = {
  id: FindingId;
  title: string;
  severity: 'high' | 'medium' | 'low';
  certainty: 'certain' | 'check'; // certain: the footer proves it; check: likely, but depends on how the data is used
  guidance?: boolean; // a size threshold, not a rule
  what: string;
  why: string;
  fix: string;
  columns?: string[];
};
const SEV = { high: 0, medium: 1, low: 2 };
const size = (n: number) => (n >= MB ? `${+(n / MB).toFixed(1)} MB` : n >= 1024 ? `${+(n / 1024).toFixed(1)} KB` : `${n} bytes`);
export { size as formatSize };

/** Share of row-group pairs whose [min, max] ranges overlap; undefined when the column has no usable statistics. */
export function overlapShare(c: ColumnSummary): number | undefined {
  const ranges = c.chunks.map((ch) => [statValue(ch.stats?.min, c.el), statValue(ch.stats?.max, c.el)] as const);
  if (ranges.some(([a, b]) => !a || !b)) return undefined;
  const r = ranges.map(([a, b]) => [a!.key, b!.key] as const);
  if (r.every(([a, b]) => a === r[0][0] && b === r[0][1] && a === b)) return undefined; // one constant value: nothing to prune
  let pairs = 0, overlaps = 0;
  for (let i = 0; i < r.length; i++) for (let j = i + 1; j < r.length; j++) {
    pairs++;
    if (r[i][0] <= r[j][1] && r[j][0] <= r[i][1]) overlaps++;
  }
  return pairs ? overlaps / pairs : undefined;
}

export function findings(f: Footer, fileSize: number, t = THRESHOLDS): Finding[] {
  const out: Finding[] = [];
  const cols = columns(f);
  const name = (c: ColumnSummary) => c.path.join('.');
  const rgs = f.rowGroups;

  if (fileSize < t.smallFile) out.push({
    id: 'PQ01', title: 'Small file', severity: 'low', certainty: 'certain', guidance: true,
    what: `The file is ${size(fileSize)}, under ${size(t.smallFile)}.`,
    why: 'Many small files slow every query that reads them: each file costs an open, a footer read and a task.',
    fix: 'Write fewer, larger files (aim for 128 MB to 1 GB), or compact them (Delta OPTIMIZE, Iceberg rewrite_data_files, or a periodic rewrite).',
  });
  const avg = rgs.length ? rgs.reduce((a, r) => a + r.uncompressed, 0) / rgs.length : 0;
  if (rgs.length > 1 && avg < t.smallRowGroup) out.push({
    id: 'PQ02', title: 'Small row groups', severity: 'medium', certainty: 'certain', guidance: true,
    what: `${rgs.length} row groups averaging ${size(avg)} uncompressed, under ${size(t.smallRowGroup)}.`,
    why: 'Each row group has its own metadata and pages; small ones mean more overhead per row and worse compression.',
    fix: 'Raise the writer\'s row group size (pyarrow row_group_size, Spark parquet.block.size, DuckDB ROW_GROUP_SIZE), or write fewer, larger batches.',
  });
  const huge = rgs.filter((r) => r.uncompressed > t.hugeRowGroup);
  if (huge.length) out.push({
    id: 'PQ03', title: 'Huge row group', severity: 'medium', certainty: 'certain', guidance: true,
    what: `${huge.length} row group${huge.length > 1 ? 's are' : ' is'} over ${size(t.hugeRowGroup)} uncompressed (largest ${size(Math.max(...huge.map((r) => r.uncompressed)))}).`,
    why: 'A row group is the unit engines read in parallel; one huge group limits parallelism and needs a lot of memory to write and read.',
    fix: 'Lower the writer\'s row group size so a file holds several row groups of 128 MB to 512 MB.',
  });
  const raw = cols.filter((c) => c.codecs.includes('UNCOMPRESSED'));
  if (raw.length) out.push({
    id: 'PQ04', title: 'Uncompressed columns', severity: 'medium', certainty: 'certain',
    what: `${raw.length} of ${cols.length} columns are stored without compression.`,
    why: 'Uncompressed data is usually several times larger: more storage, and more bytes to read for every query.',
    fix: 'Write with compression="zstd" or "snappy" (the default in most writers).', columns: raw.map(name),
  });
  const noStats = cols.filter((c) => !c.hasStats && !(c.nulls !== undefined && c.nulls === c.chunks.reduce((a, ch) => a + ch.values, 0)));
  if (noStats.length) out.push({
    id: 'PQ05', title: 'Missing statistics', severity: 'medium', certainty: 'certain',
    what: `${noStats.length} of ${cols.length} columns have no min/max statistics in at least one row group.`,
    why: 'Without min/max, engines can\'t skip row groups when a query filters on the column: they read everything.',
    fix: 'Write with statistics on (pyarrow write_statistics=True, the default). INT96 timestamps never get them: write TIMESTAMP instead.', columns: noStats.map(name),
  });
  const int96 = cols.filter((c) => c.el.physical === 'INT96');
  if (int96.length) out.push({
    id: 'PQ06', title: 'Legacy INT96 timestamps', severity: 'medium', certainty: 'certain',
    what: `${int96.length} column${int96.length > 1 ? 's use' : ' uses'} the deprecated INT96 type.`,
    why: 'INT96 is deprecated, has no statistics, and engines disagree on its time zone; common in old Spark and Hive output.',
    fix: 'Write TIMESTAMP(MICROS) instead: Spark spark.sql.parquet.outputTimestampType=TIMESTAMP_MICROS; pyarrow use_deprecated_int96_timestamps=False.', columns: int96.map(name),
  });
  const local = cols.filter((c) => c.el.logical?.kind === 'TIMESTAMP' && !c.el.logical.utc);
  if (local.length) out.push({
    id: 'PQ07', title: 'Timestamps not UTC-adjusted', severity: 'low', certainty: 'check',
    what: `${local.length} timestamp column${local.length > 1 ? 's are' : ' is'} marked isAdjustedToUTC = false: a wall-clock time with no zone.`,
    why: 'Readers can\'t know which zone it was written in. If the data is really UTC or one zone, it can shift by hours when read elsewhere, often around DST.',
    fix: 'Check it is meant as local time. If it is an instant, write it zone-aware (UTC); otherwise document the zone next to the column.', columns: local.map(name),
  });
  const nanos = cols.filter((c) => (c.el.logical?.kind === 'TIMESTAMP' || c.el.logical?.kind === 'TIME') && c.el.logical.unit === 'NANOS');
  if (nanos.length) out.push({
    id: 'PQ08', title: 'Nanosecond timestamps', severity: 'medium', certainty: 'certain',
    what: `${nanos.length} column${nanos.length > 1 ? 's use' : ' uses'} nanosecond precision.`,
    why: 'Several engines (BigQuery, Databricks, older Spark and Hive) store microseconds at most: they truncate or reject nanoseconds.',
    fix: 'Write microseconds unless you need nanoseconds: pyarrow coerce_timestamps="us"; pandas .astype("datetime64[us]").', columns: nanos.map(name),
  });
  if (rgs.length >= t.pruningMinRowGroups) {
    const poor = cols.map((c) => ({ c, s: overlapShare(c) })).filter((x) => x.s !== undefined && x.s >= t.pruningOverlap);
    if (poor.length) out.push({
      id: 'PQ09', title: 'Poor pruning', severity: 'low', certainty: 'check',
      what: `For ${poor.length} column${poor.length > 1 ? 's' : ''}, the row groups' min/max ranges mostly overlap, so a filter on ${poor.length > 1 ? 'them' : 'it'} can't skip row groups.`,
      why: 'Engines skip a row group only when its min/max range excludes the filter value. Unsorted data puts every value range in every group.',
      fix: 'If queries filter on one of these, sort by it when writing (ORDER BY, or Delta Z-ORDER / Iceberg sort order). Columns you never filter on don\'t matter.',
      columns: poor.map((x) => `${name(x.c)} (${Math.round(x.s! * 100)}% of pairs overlap)`),
    });
  }
  const empty = cols.filter((c) => c.path.length === 1 && f.rows > 0 && c.nulls === f.rows);
  if (empty.length) out.push({
    id: 'PQ10', title: 'All-null columns', severity: 'low', certainty: 'certain',
    what: `${empty.length} column${empty.length > 1 ? 's are' : ' is'} NULL in every row.`,
    why: 'Often an upstream field that was renamed or stopped being filled, or a join that never matched.',
    fix: 'Check the source still sends it. Drop it if it is never filled.', columns: empty.map(name),
  });
  const money = cols.filter((c) => (c.el.physical === 'FLOAT' || c.el.physical === 'DOUBLE') && MONEY.test(c.path.at(-1)!));
  if (money.length) out.push({
    id: 'PQ11', title: 'Money stored as floating point?', severity: 'medium', certainty: 'check',
    what: `${money.length} column${money.length > 1 ? 's look' : ' looks'} like money by name but ${money.length > 1 ? 'are' : 'is'} FLOAT/DOUBLE.`,
    why: 'Binary floating point can\'t hold most decimal fractions exactly (0.1 + 0.2 ≠ 0.3), so sums drift by cents.',
    fix: 'If it is money, write DECIMAL(p,s), e.g. DECIMAL(18,2). If it is a measurement, ignore this.', columns: money.map(name),
  });
  const uns = cols.filter((c) => unsigned(c.el));
  if (uns.length) out.push({
    id: 'PQ12', title: 'Unsigned integers', severity: 'low', certainty: 'certain',
    what: `${uns.length} column${uns.length > 1 ? 's are' : ' is'} unsigned.`,
    why: 'Snowflake, BigQuery and Databricks have no unsigned types: UINT64 values above 2^63 − 1 don\'t fit a signed 64-bit integer.',
    fix: 'Write signed integers if the values allow; see the DDL tab for the widened types.', columns: uns.map((c) => `${name(c)} (${typeText(c.el)})`),
  });
  return out.sort((a, b) => SEV[a.severity] - SEV[b.severity] || a.id.localeCompare(b.id));
}

// ---- several files ----

export type Drift = { file: string; added: string[]; removed: string[]; changed: { name: string; from: string; to: string }[]; nullability: { name: string; from: string; to: string }[] };

const signature = (x: Field): string => (x.children.length ? `${typeText(x.el)} {${x.children.map((c) => `${c.name}: ${signature(c)}`).join(', ')}}` : typeText(x.el));

/** Each file's top-level columns against the first file's. */
export function drift(files: { name: string; footer: Footer }[]): Drift[] {
  if (files.length < 2) return [];
  const top = (f: Footer) => new Map(schemaTree(f).map((x) => [x.name, x]));
  const base = top(files[0].footer);
  return files.slice(1).map(({ name, footer }) => {
    const cur = top(footer);
    return {
      file: name,
      added: [...cur.keys()].filter((k) => !base.has(k)),
      removed: [...base.keys()].filter((k) => !cur.has(k)),
      changed: [...cur].filter(([k, v]) => base.has(k) && signature(base.get(k)!) !== signature(v)).map(([k, v]) => ({ name: k, from: signature(base.get(k)!), to: signature(v) })),
      nullability: [...cur].filter(([k, v]) => base.has(k) && base.get(k)!.el.repetition !== v.el.repetition).map(([k, v]) => ({ name: k, from: base.get(k)!.el.repetition ?? '?', to: v.el.repetition ?? '?' })),
    };
  }).filter((d) => d.added.length || d.removed.length || d.changed.length || d.nullability.length);
}

export const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : 0;
};
