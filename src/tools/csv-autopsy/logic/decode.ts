// Bytes → text: BOM, encoding, and where the bytes stop being valid. Pure (TextDecoder is not DOM).

export type Encoding = 'utf-8' | 'utf-16le' | 'utf-16be' | 'windows-1252';
export const ENCODINGS: Encoding[] = ['utf-8', 'utf-16le', 'utf-16be', 'windows-1252'];

export type Decoded = {
  text: string;
  encoding: Encoding;
  bom: number; // BOM length in bytes (0 = none)
  /** Not valid UTF-8: how many bad sequences, the first one's byte offset, and how it was read instead. */
  invalid?: { count: number; firstByte: number; readAs: 'utf-8 with replacements' | 'windows-1252' };
  guessed?: string; // why an encoding was assumed without a BOM
};

function bomOf(b: Uint8Array): [Encoding, number] | null {
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return ['utf-8', 3];
  if (b[0] === 0xff && b[1] === 0xfe) return ['utf-16le', 2];
  if (b[0] === 0xfe && b[1] === 0xff) return ['utf-16be', 2];
  return null;
}

// ASCII text in UTF-16 has a zero byte in every other position.
function utf16Guess(b: Uint8Array): Encoding | null {
  const n = Math.min(b.length, 4096) & ~1;
  if (n < 4) return null;
  let even = 0, odd = 0;
  for (let i = 0; i < n; i += 2) {
    if (b[i] === 0) even++;
    if (b[i + 1] === 0) odd++;
  }
  const pairs = n / 2;
  if (odd / pairs > 0.4 && even / pairs < 0.05) return 'utf-16le';
  if (even / pairs > 0.4 && odd / pairs < 0.05) return 'utf-16be';
  return null;
}

/** Bad UTF-8 sequences (count and first offset) and how many valid multi-byte characters there are. */
export function scanUtf8(b: Uint8Array, from = 0) {
  let bad = 0, first = -1, multi = 0, i = from;
  while (i < b.length) {
    const c = b[i];
    if (c < 0x80) { i++; continue; }
    const need = c >= 0xc2 && c <= 0xdf ? 1 : c >= 0xe0 && c <= 0xef ? 2 : c >= 0xf0 && c <= 0xf4 ? 3 : 0;
    let ok = need > 0;
    for (let k = 1; ok && k <= need; k++) ok = i + k < b.length && (b[i + k] & 0xc0) === 0x80;
    if (ok) { multi++; i += need + 1; } else { bad++; if (first < 0) first = i; i++; }
  }
  return { bad, first, multi };
}

export function decode(bytes: Uint8Array, forced?: Encoding): Decoded {
  const found = bomOf(bytes);
  let encoding: Encoding;
  let bom = 0;
  let guessed: string | undefined;
  if (forced) {
    encoding = forced;
    if (found?.[0] === forced) bom = found[1];
  } else if (found) {
    [encoding, bom] = found;
  } else {
    const g = utf16Guess(bytes);
    encoding = g ?? 'utf-8';
    if (g) guessed = `No byte order mark, but every other byte is zero: read as ${g.toUpperCase()}.`;
  }
  const body = bytes.subarray(bom);
  let invalid: Decoded['invalid'];
  if (encoding === 'utf-8') {
    try {
      new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(body);
    } catch {
      const s = scanUtf8(bytes, bom);
      // Some valid multi-byte characters: it is UTF-8 with damage. None: probably a single-byte encoding.
      const readAs = s.multi > 0 || forced === 'utf-8' ? 'utf-8 with replacements' : 'windows-1252';
      invalid = { count: Math.max(s.bad, 1), firstByte: s.first < 0 ? bom : s.first, readAs };
      if (readAs === 'windows-1252') encoding = 'windows-1252';
    }
  }
  const text = new TextDecoder(encoding, { ignoreBOM: true }).decode(body);
  return { text, encoding, bom, invalid, guessed };
}

/** Byte offsets for char indices (sorted or not), in one pass. Exact except after invalid UTF-8. */
export function byteOffsets(text: string, idx: number[], encoding: Encoding, bom: number): Map<number, number> {
  const want = [...new Set(idx)].sort((a, b) => a - b);
  const out = new Map<number, number>();
  if (encoding !== 'utf-8') {
    const w = encoding === 'windows-1252' ? 1 : 2;
    for (const i of want) out.set(i, bom + i * w);
    return out;
  }
  let bytes = bom, ci = 0;
  for (const target of want) {
    for (; ci < target && ci < text.length; ci++) {
      const c = text.charCodeAt(ci);
      bytes += c < 0x80 ? 1 : c < 0x800 ? 2 : c >= 0xd800 && c <= 0xdbff ? 4 : c >= 0xdc00 && c <= 0xdfff ? 0 : 3;
    }
    out.set(target, bytes);
  }
  return out;
}
