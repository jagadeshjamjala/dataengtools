// The one keyed primitive every method derives from: HMAC-SHA-256(secret, purpose \x1f domain \x1f value), through
// Web Crypto. Same secret + domain + value → same bytes, in any file; the Python export computes the same thing.
// The secret and every digest stay in memory.

export type Keyed = (purpose: string, domain: string, value: string) => Promise<Uint8Array>;

export async function keyed(secret: string): Promise<Keyed> {
  if (!secret) throw new Error('A secret is needed.');
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const cache = new Map<string, Promise<Uint8Array>>();
  return (purpose, domain, value) => {
    const msg = `${purpose}\x1f${domain}\x1f${value}`;
    let p = cache.get(msg);
    if (!p) {
      p = crypto.subtle.sign('HMAC', key, new TextEncoder().encode(msg)).then((b) => new Uint8Array(b));
      cache.set(msg, p);
    }
    return p;
  };
}

/** A random secret (32 bytes from the platform CSPRNG), base64url. */
export function randomSecret(): string {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
/** First 4 bytes as an unsigned integer. */
export const u32 = (b: Uint8Array, at = 0) => ((b[at] << 24) >>> 0) + (b[at + 1] << 16) + (b[at + 2] << 8) + b[at + 3];

const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford: no I, L, O, U
/** The first n base32 characters of the digest (5 bits each, most significant first). */
export function base32(b: Uint8Array, n: number): string {
  let out = '';
  for (let i = 0; i < n; i++) {
    const bit = i * 5, byte = bit >> 3, off = bit & 7;
    const two = (b[byte] << 8) | (b[byte + 1] ?? 0);
    out += B32[(two >> (11 - off)) & 31];
  }
  return out;
}
