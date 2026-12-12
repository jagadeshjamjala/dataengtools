import { categories, problems, type Problem, type Category, type Difficulty, type Execution, type LicenseKind, type Profile } from '../types';

export type Filters = { q: string; problem?: Problem; category?: Category; difficulty?: Difficulty; license?: LicenseKind; execution?: Execution };

const nameHit = (p: Profile, words: string[]) => (words.length > 0 && words.every((w) => p.name.toLowerCase().includes(w)) ? 1 : 0);
const haystack = (p: Profile) =>
  [p.name, categories[p.category], p.problem, p.useCase, p.replaceOrComplement, ...p.solves.map((s) => problems[s])].join(' ').toLowerCase();

/** Profiles matching every word of the query (name, category, problem) and every chosen filter. Name matches first, then by name. */
export function searchProfiles(list: Profile[], f: Filters): Profile[] {
  const words = f.q.toLowerCase().split(/\s+/).filter(Boolean);
  return list
    .filter((p) => !f.problem || p.solves.includes(f.problem))
    .filter((p) => (!f.category || p.category === f.category) && (!f.difficulty || p.difficulty === f.difficulty))
    .filter((p) => (!f.license || p.license.kind === f.license) && (!f.execution || p.execution.includes(f.execution)))
    .filter((p) => words.every((w) => haystack(p).includes(w)))
    .sort((a, b) => nameHit(b, words) - nameHit(a, words) || a.name.localeCompare(b.name));
}

export const STALE_DAYS = 180;
/** True when the license and links were last checked more than 180 days before `today` (both YYYY-MM-DD). */
export const isStale = (verified: string, today: string) => (Date.parse(today) - Date.parse(verified)) / 86_400_000 > STALE_DAYS;
