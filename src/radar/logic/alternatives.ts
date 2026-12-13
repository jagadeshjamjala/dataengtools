import type { KnownTool } from '../known';
import type { Problem, Profile } from '../types';

export type Alternative = { profile: Profile; covers: Problem[] };

const OPEN = new Set(['permissive', 'copyleft']);

/** Radar profiles that do at least one of the tool's jobs: most jobs covered first, open source before others, then by name. */
export function findAlternatives(tool: Pick<KnownTool, 'id' | 'solves'>, profiles: Profile[]): Alternative[] {
  return profiles
    .filter((p) => p.id !== tool.id)
    .map((profile) => ({ profile, covers: tool.solves.filter((s) => profile.solves.includes(s)) }))
    .filter((a) => a.covers.length > 0)
    .sort(
      (a, b) =>
        b.covers.length - a.covers.length ||
        Number(OPEN.has(b.profile.license.kind)) - Number(OPEN.has(a.profile.license.kind)) ||
        a.profile.name.localeCompare(b.profile.name),
    );
}
