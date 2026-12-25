import { isCause, type CauseId } from '../../../practice/causes';

export const MAX_GUESSES = 3;

/** One puzzle's progress. `daily` is true only when it was played on its own day (it then counts toward the streak). */
export type Play = { guesses: CauseId[]; hint: boolean; daily: boolean };
/** Stored practice progress, keyed by Data Bug number. Holds cause IDs and flags, never anything typed. */
export type Progress = Record<string, Play>;

export const status = (p: Play, answer: CauseId): 'playing' | 'won' | 'lost' =>
  p.guesses.includes(answer) ? 'won' : p.guesses.length >= MAX_GUESSES ? 'lost' : 'playing';

export function guess(p: Play, cause: CauseId, answer: CauseId): Play {
  if (status(p, answer) !== 'playing' || p.guesses.includes(cause)) return p;
  return { ...p, guesses: [...p.guesses, cause] };
}

/** The share text. It shows only right/wrong per guess, never which causes were picked. */
export function shareText(n: number, p: Play, answer: CauseId, url: string): string {
  const squares = p.guesses.map((g) => (g === answer ? '🟩' : '🟥')).join('');
  const score = status(p, answer) === 'won' ? `${p.guesses.length}/${MAX_GUESSES}` : `X/${MAX_GUESSES}`;
  return `Data Bug #${n} ${squares} ${score}${p.hint ? ' 💡' : ''}\ndataengtools: ${url}`;
}

/** Stored progress is untrusted (another tab, an old version, a hand edit): keep only well-formed entries. */
export function readProgress(raw: unknown): Progress {
  const out: Progress = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const p = v as Partial<Play> | null;
    if (!/^[1-9]\d{0,5}$/.test(k) || !p || typeof p !== 'object' || !Array.isArray(p.guesses)) continue;
    const guesses = p.guesses.filter((g): g is CauseId => typeof g === 'string' && isCause(g));
    if (guesses.length !== p.guesses.length || guesses.length > MAX_GUESSES || new Set(guesses).size !== guesses.length) continue;
    out[k] = { guesses, hint: p.hint === true, daily: p.daily === true };
  }
  return out;
}

export type Stats = { played: number; winPct: number; current: number; best: number; dist: [number, number, number, number] };

/** Stats over daily plays only. `answerOf` gives each number's answer; `today` is today's number. */
export function stats(progress: Progress, answerOf: (n: number) => CauseId, today: number): Stats {
  const result = new Map<number, 'won' | 'lost'>();
  for (const [k, p] of Object.entries(progress)) {
    const n = Number(k);
    const s = status(p, answerOf(n));
    if (p.daily && s !== 'playing') result.set(n, s);
  }
  const dist: Stats['dist'] = [0, 0, 0, 0];
  let wins = 0;
  for (const [n, r] of result) {
    if (r === 'won') { wins++; dist[progress[n].guesses.length - 1]++; } else dist[3]++;
  }
  let best = 0, run = 0;
  for (const n of [...result.keys()].sort((a, b) => a - b)) {
    run = result.get(n) === 'won' && result.get(n - 1) === 'won' ? run + 1 : result.get(n) === 'won' ? 1 : 0;
    best = Math.max(best, run);
  }
  // Today not finished yet doesn't break the streak; it runs back from yesterday.
  let current = 0;
  for (let n = result.has(today) ? today : today - 1; result.get(n) === 'won'; n--) current++;
  return { played: result.size, winPct: result.size ? Math.round((wins / result.size) * 100) : 0, current, best, dist };
}
