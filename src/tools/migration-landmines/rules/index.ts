import { sqlserverRules } from './sqlserver';
import { teradataRules } from './teradata';
import { isSame, type Rule, type Source, type Target } from './types';

export const allRules: Rule[] = [...teradataRules, ...sqlserverRules];
export const TARGETS: Target[] = ['snowflake', 'databricks', 'bigquery'];

/** Only rules verified for this target ship. */
export const shippedRules = (source: Source, target: Target) =>
  allRules.filter((r) => {
    const s = r.targets[target];
    return r.source === source && s && !isSame(s) && s.verified;
  });

/** Rules that are not landmines on this target, with why. */
export const sameRules = (source: Source, target: Target) =>
  allRules.flatMap((r) => {
    const s = r.targets[target];
    return r.source === source && s && isSame(s) ? [{ rule: r, same: s }] : [];
  });

