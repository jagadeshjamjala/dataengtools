import { sqlserverRules } from './sqlserver';
import { teradataRules } from './teradata';
import type { Rule, Source } from './types';

export const allRules: Rule[] = [...teradataRules, ...sqlserverRules];
/** Only verified rules ship. */
export const shippedRules = (source: Source) => allRules.filter((r) => r.source === source && r.verified);
