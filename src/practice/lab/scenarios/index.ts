import { lateCounts } from './late-counts';
import { regionGap } from './region-gap';
import { revenueTooHigh } from './revenue-too-high';

export const scenarios = [revenueTooHigh, lateCounts, regionGap];
export const scenarioById = (id: string) => scenarios.find((s) => s.id === id);

/** Stored lab progress: scenario ID → outcome. Never the SQL typed. Untrusted on read: unknown IDs and values are dropped. */
export type LabProgress = Record<string, 'solved' | 'gave-up'>;
export function readLabProgress(raw: unknown): LabProgress {
  const out: LabProgress = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) if (scenarioById(k) && (v === 'solved' || v === 'gave-up')) out[k] = v;
  return out;
}
