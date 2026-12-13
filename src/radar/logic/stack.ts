import type { Execution, Problem, Profile } from '../types';

export type StackOptions = { openOnly: boolean; execution?: Execution };
export type StackRow = { job: Problem; candidates: Profile[] }; // candidates[0] is the suggestion

const OPEN = new Set(['permissive', 'copyleft']);
const LEVEL = { beginner: 0, intermediate: 1, advanced: 2 } as const;

/** For each chosen job, the Radar tools that do it. Suggested first: covers more of the chosen jobs (fewer tools), open source, easier, then by name. */
export function buildStack(jobs: Problem[], profiles: Profile[], o: StackOptions): StackRow[] {
  const ok = profiles.filter((p) => (!o.openOnly || OPEN.has(p.license.kind)) && (!o.execution || p.execution.includes(o.execution)));
  const reach = (p: Profile) => jobs.filter((j) => p.solves.includes(j)).length;
  const ranked = [...ok].sort(
    (a, b) =>
      reach(b) - reach(a) ||
      Number(OPEN.has(b.license.kind)) - Number(OPEN.has(a.license.kind)) ||
      LEVEL[a.difficulty] - LEVEL[b.difficulty] ||
      a.name.localeCompare(b.name),
  );
  return jobs.map((job) => ({ job, candidates: ranked.filter((p) => p.solves.includes(job)) }));
}

/** The distinct tools in a stack, in job order. */
export const stackTools = (picks: (Profile | undefined)[]) => [...new Set(picks.filter((p): p is Profile => !!p))];
