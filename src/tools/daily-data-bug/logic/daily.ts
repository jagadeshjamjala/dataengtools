import { puzzles, type Puzzle } from './puzzles';

/** Data Bug number for a moment: days since launch + 1, by the user's local calendar date (like Wordle). Never below 1. */
export function dayNumber(now: Date, launch: string): number {
  const [y, m, d] = launch.split('-').map(Number);
  // Both sides are calendar dates at UTC midnight, so DST (a 23- or 25-hour local day) can't shift the count.
  const days = Math.round((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - Date.UTC(y, m - 1, d)) / 86_400_000);
  return Math.max(1, days + 1);
}

/** The puzzle for Data Bug #n. After the list runs out it cycles from the first and says it's a replay. */
export function puzzleFor(n: number, list: Puzzle[] = puzzles): { puzzle: Puzzle; replay: boolean } {
  return { puzzle: list[(n - 1) % list.length], replay: n > list.length };
}
