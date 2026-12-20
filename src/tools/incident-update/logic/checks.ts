// Wording checks: jargon (leadership and business only) and blame (everyone). Hints, never blocking. Pure.
import type { Incident } from './incident';
import type { Audience } from './render';

export type Hint = { kind: 'jargon' | 'blame'; field: string; found: string; suggestion: string };

// Whole words, case-insensitive. Engineers read these fine; leaders and business users often don't.
export const JARGON: [RegExp, string][] = [
  [/\bDAGs?\b/i, 'the scheduled job'],
  [/\bupstream\b/i, 'the source system'],
  [/\bdownstream\b/i, 'the reports that use it'],
  [/\bidempoten(?:t|cy)\b/i, 'safe to run again'],
  [/\bback-?fill(?:s|ed|ing)?\b/i, 'reload the missing data'],
  [/\bpartitions?\b/i, "a day's (or part's) data"],
  [/\bschemas?\b/i, "the table's structure"],
  [/\bnulls?\b/i, 'blank (empty) values'],
  [/\bE[LT]L\b/i, 'the data load'],
  [/\bmerge(?:s|d)?\b/i, 'combine (or update)'],
  [/\bdedup(?:e|ed|lication)?\b/i, 'remove duplicates'],
  [/\bingestion\b/i, 'loading'],
  [/\bCDC\b/, 'the change feed'],
  [/\btruncat(?:e|ed|ion)\b/i, 'cut off (or emptied)'],
  [/\bstack ?trace\b/i, 'error details'],
];

export const BLAME: RegExp[] = [
  /\b[\w-]{1,40} team (?:broke|messed up|screwed up|forgot|failed to)\b/i,
  /\bsomeone (?:forgot|broke|messed up|didn't|did not)\b/i,
  /\b(?:user|human|operator) error\b/i,
  /\b(?:their|his|her|[\w-]{1,40}'s) (?:mistake|fault)\b/i,
  /\bcareless(?:ly|ness)?\b/i,
  /\bshould have known\b/i,
];
const BLAME_TIP = 'Say what happened to the system, not who did it (e.g. "a config change stopped the load").';

/** The fields that appear in each audience's update. */
function fields(x: Incident, a: Audience): [string, string][] {
  const common: [string, string][] = [['Title', x.title], ...x.assets.map((s): [string, string] => ['Affected', s])];
  const resolved: [string, string][] = x.status === 'resolved' ? [['Correct now', x.correctRange], ['Rerun / refresh', x.refresh]] : [];
  if (a === 'leadership') return [...common, ['Decision', x.decision], ...resolved];
  const more: [string, string][] = [['Data affected', x.dataRange], ['Workaround', x.workaround], ['Cause', x.causeKnown ? x.cause : ''], ...resolved,
    ...(x.status === 'resolved' ? [['What was corrected', x.corrected] as [string, string]] : [])];
  if (a === 'business') return [...common, ...more];
  return [...common, ['Decision', x.decision], ...more, ...x.timeline.map((e): [string, string] => ['Timeline', e.text])];
}

export function hints(x: Incident, a: Audience): Hint[] {
  const out: Hint[] = [];
  for (const [field, text] of fields(x, a)) {
    if (!text.trim()) continue;
    if (a !== 'engineering') {
      for (const [re, suggestion] of JARGON) {
        const m = re.exec(text);
        if (m) out.push({ kind: 'jargon', field, found: m[0], suggestion });
      }
    }
    for (const re of BLAME) {
      const m = re.exec(text);
      if (m) out.push({ kind: 'blame', field, found: m[0], suggestion: BLAME_TIP });
    }
  }
  return out;
}
