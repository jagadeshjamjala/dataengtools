// The only things ever stored: favorite tool IDs, recent tool IDs, theme, and practice progress (puzzle numbers, guess
// results, streak dates). Never user input, never typed SQL.
import type { Tool } from '../registry';

const read = (key: string): string[] => {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
};
const write = (key: string, ids: string[]) => {
  try {
    localStorage.setItem(key, JSON.stringify(ids));
  } catch {
    /* storage blocked or full: preferences just don't persist */
  }
};

/** Practice progress (Daily Data Bug). The caller validates what comes back: storage is untrusted. */
export function readPractice(key: string): unknown {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null'); } catch { return null; }
}
export function writePractice(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage blocked: progress lasts until reload */ }
}

export const getFavorites = () => read('det:favorites');
export const getRecents = () => read('det:recents');
export function toggleFavorite(id: string) {
  const f = getFavorites();
  write('det:favorites', f.includes(id) ? f.filter((x) => x !== id) : [...f, id]);
}
export const addRecent = (id: string) => write('det:recents', [id, ...getRecents().filter((x) => x !== id)].slice(0, 5));

/** Pure: favorites first, then recents (most recent first), then the rest in registry order; live before soon within each. */
export function rankTools(list: Tool[], favorites: string[], recents: string[]): Tool[] {
  const score = (t: Tool) => {
    const f = favorites.includes(t.id) ? 0 : 1;
    const r = recents.indexOf(t.id);
    return [f, r === -1 ? Infinity : r, t.status === 'live' ? 0 : 1];
  };
  return [...list].sort((a, b) => {
    const [x, y] = [score(a), score(b)];
    return x[0] - y[0] || x[1] - y[1] || x[2] - y[2] || list.indexOf(a) - list.indexOf(b);
  });
}

/** Pure: case-insensitive match on name, one-liner and keywords; every word must match. */
export function searchTools(list: Tool[], query: string): Tool[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return list.filter((t) => {
    const hay = [t.name, t.oneLiner, ...t.keywords].join(' ').toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}
