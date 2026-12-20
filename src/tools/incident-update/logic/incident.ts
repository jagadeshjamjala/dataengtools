// The incident, its times, and its validation. Pure.
import { instantOf, isValidZone, wallOf } from '../../backfill-planner/logic/zone';

export const STATUSES = ['investigating', 'identified', 'monitoring', 'resolved'] as const;
export type Status = (typeof STATUSES)[number];
export const STATUS_NAME: Record<Status, string> = { investigating: 'Investigating', identified: 'Identified', monitoring: 'Monitoring', resolved: 'Resolved' };
export const SEVERITIES = ['SEV1', 'SEV2', 'SEV3'] as const;
export type Severity = (typeof SEVERITIES)[number];
export const PROBLEMS = ['stale', 'missing', 'wrong', 'duplicated', 'delayed', 'down'] as const;
export type Problem = (typeof PROBLEMS)[number];
export const PROBLEM_NAME: Record<Problem, string> = { stale: 'Stale data', missing: 'Missing data', wrong: 'Wrong data', duplicated: 'Duplicated data', delayed: 'Delayed data', down: 'Pipeline down' };

export const DEFAULT_SEVERITY: Record<Severity, string> = {
  SEV1: 'Key decisions or customers affected now; all hands until fixed.',
  SEV2: 'Important reports wrong or late; fix today.',
  SEV3: 'Limited impact or a workaround exists; fix in normal hours.',
};

/** Times are wall-clock values ("2026-03-08T09:00", as a datetime-local input gives them) in the incident's time zone. */
export type Incident = {
  title: string;
  status: Status;
  severity: Severity;
  severityDefs: Record<Severity, string>;
  problem: Problem;
  assets: string[];
  audiences: string[];
  dataRange: string;
  timeZone: string;
  startedAt: string;
  detectedAt: string;
  workaround: string;
  causeKnown: boolean;
  cause: string;
  eta: string;
  nextUpdate: string;
  decision: string; // what leadership needs to decide, if anything
  owner: string;
  ticket: string;
  timeline: { at: string; text: string }[];
  // Resolved
  resolvedAt: string;
  corrected: string; // what was corrected
  correctRange: string; // the data range now correct
  refresh: string; // what anyone has to rerun or refresh ("" = not said yet)
};

export const blankIncident = (timeZone = 'UTC'): Incident => ({
  title: '', status: 'investigating', severity: 'SEV2', severityDefs: { ...DEFAULT_SEVERITY }, problem: 'stale', assets: [], audiences: [],
  dataRange: '', timeZone, startedAt: '', detectedAt: '', workaround: '', causeKnown: false, cause: '', eta: '', nextUpdate: '',
  decision: '', owner: '', ticket: '', timeline: [], resolvedAt: '', corrected: '', correctRange: '', refresh: '',
});

const WALL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;
export const isWall = (s: string) => WALL.test(s);

/** The instant (ms) of a wall time in tz, or undefined when it isn't a full date and time. */
export function instant(wall: string, tz: string): number | undefined {
  const m = WALL.exec(wall);
  if (!m || !isValidZone(tz)) return undefined;
  return instantOf({ y: +m[1], m: +m[2], d: +m[3], hh: +m[4], mm: +m[5] }, tz);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const zoneName = (ms: number, tz: string) =>
  new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'short' }).formatToParts(ms).find((p) => p.type === 'timeZoneName')?.value ?? tz;
const clock12 = (hh: number, mm: number) => `${hh % 12 || 12}:${String(mm).padStart(2, '0')} ${hh < 12 ? 'AM' : 'PM'}`;
const clock24 = (hh: number, mm: number) => `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;

/** "Mar 8, 9:00 AM EDT (13:00 UTC)": always the chosen zone and UTC, with the UTC date when it differs. */
export function formatTime(wall: string, tz: string): string {
  const ms = instant(wall, tz);
  if (ms === undefined) return wall;
  const w = wallOf(ms, tz), u = wallOf(ms, 'UTC');
  const day = (x: typeof w) => `${MONTHS[x.m - 1]} ${x.d}`;
  if (tz === 'UTC' || tz === 'Etc/UTC') return `${day(u)}, ${clock24(u.hh, u.mm)} UTC`;
  const sameDay = w.d === u.d && w.m === u.m;
  return `${day(w)}, ${clock12(w.hh, w.mm)} ${zoneName(ms, tz)} (${sameDay ? '' : `${day(u)} `}${clock24(u.hh, u.mm)} UTC)`;
}

/** "3 h 20 min" between two wall times, or undefined. */
export function duration(from: string, to: string, tz: string): string | undefined {
  const a = instant(from, tz), b = instant(to, tz);
  if (a === undefined || b === undefined || b < a) return undefined;
  const mins = Math.round((b - a) / 60000);
  const d = Math.floor(mins / 1440), h = Math.floor((mins % 1440) / 60), m = mins % 60;
  return [d && `${d} d`, h && `${h} h`, (m || !(d || h)) && `${m} min`].filter(Boolean).join(' ');
}

/** What must be filled before any update goes out. An update never leaves without its next-update time. */
export function problems(x: Incident): string[] {
  const out: string[] = [];
  if (!x.title.trim()) out.push('Add a title.');
  if (!isValidZone(x.timeZone)) out.push('Choose a valid time zone.');
  if (x.status !== 'resolved') {
    if (!x.nextUpdate) out.push('Set "Next update by": every update that is not Resolved says when the next one comes.');
    else if (!isWall(x.nextUpdate)) out.push('"Next update by" needs a date and a time.');
  } else {
    if (!x.corrected.trim()) out.push('Resolved: say what was corrected.');
    if (!x.correctRange.trim()) out.push('Resolved: say which data is now correct.');
    if (!x.refresh.trim()) out.push('Resolved: say whether anyone has to rerun or refresh anything (or that nobody does).');
  }
  for (const [k, label] of [['startedAt', 'Started'], ['detectedAt', 'Detected'], ['eta', 'ETA'], ['resolvedAt', 'Resolved at']] as const) {
    if (x[k] && !isWall(x[k])) out.push(`"${label}" needs a date and a time.`);
  }
  return out;
}
