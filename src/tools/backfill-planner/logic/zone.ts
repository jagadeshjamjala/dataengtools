// Wall-clock <-> instant in an IANA time zone, using only Intl. Used for the blackout window and nothing else.

const fmts = new Map<string, Intl.DateTimeFormat>();
function fmt(tz: string) {
  let f = fmts.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    fmts.set(tz, f);
  }
  return f;
}

export type Wall = { y: number; m: number; d: number; hh: number; mm: number };

export function wallOf(ms: number, tz: string): Wall {
  const p = Object.fromEntries(fmt(tz).formatToParts(ms).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, hh: +p.hour, mm: +p.minute };
}

const offsetAt = (ms: number, tz: string) => {
  const w = wallOf(ms, tz);
  return Date.UTC(w.y, w.m - 1, w.d, w.hh, w.mm) - Math.floor(ms / 60000) * 60000;
};

/** The instant a wall-clock time happens in tz. Repeated hour (fall back): the earlier one. DST gap: just after the gap. */
export function instantOf(w: Wall, tz: string): number {
  const guess = Date.UTC(w.y, w.m - 1, w.d, w.hh, w.mm);
  const a = guess - offsetAt(guess, tz);
  const b = guess - offsetAt(a, tz);
  const shows = (ms: number) => {
    const x = wallOf(ms, tz);
    return x.y === w.y && x.m === w.m && x.d === w.d && x.hh === w.hh && x.mm === w.mm;
  };
  const matching = [a, b].filter(shows);
  return matching.length ? Math.min(...matching) : Math.max(a, b);
}

export const isValidZone = (tz: string) => {
  try {
    fmt(tz);
    return true;
  } catch {
    return false;
  }
};

export const formatWall = (ms: number, tz: string) => {
  const w = wallOf(ms, tz);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${w.y}-${p(w.m)}-${p(w.d)} ${p(w.hh)}:${p(w.mm)}`;
};
