// Save and open an incident as JSON, so someone can continue the next day. Opening is a trust boundary: every field is
// checked and sized, unknown fields are dropped, and anything else is refused with a message. Pure.
import { blankIncident, PROBLEMS, SEVERITIES, STATUSES, type Incident } from './incident';

export const FORMAT = 'dataengtools.incident/1';
export const MAX_FILE = 1024 * 1024;
const MAX_TEXT = 5000, MAX_LIST = 200;

export const toFile = (x: Incident) => JSON.stringify({ format: FORMAT, incident: x }, null, 2);

export function fromFile(text: string): Incident | { error: string } {
  if (text.length > MAX_FILE) return { error: 'This file is larger than 1 MB: not an incident saved here.' };
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return { error: "This file isn't valid JSON." }; }
  const r = raw as { format?: unknown; incident?: unknown };
  if (!r || typeof r !== 'object' || r.format !== FORMAT || !r.incident || typeof r.incident !== 'object') {
    return { error: `This isn't an incident saved by this tool (expected format "${FORMAT}").` };
  }
  const s = r.incident as Record<string, unknown>;
  const x = blankIncident();
  const bad: string[] = [];
  const text1 = (k: keyof Incident) => {
    const v = s[k];
    if (v === undefined) return;
    if (typeof v !== 'string' || v.length > MAX_TEXT) bad.push(k);
    else (x as Record<string, unknown>)[k] = v;
  };
  const oneOf = <T extends string>(k: keyof Incident, allowed: readonly T[]) => {
    const v = s[k];
    if (v === undefined) return;
    if (typeof v !== 'string' || !allowed.includes(v as T)) bad.push(k);
    else (x as Record<string, unknown>)[k] = v;
  };
  const strings = (k: 'assets' | 'audiences') => {
    const v = s[k];
    if (v === undefined) return;
    if (!Array.isArray(v) || v.length > MAX_LIST || !v.every((i) => typeof i === 'string' && i.length <= MAX_TEXT)) bad.push(k);
    else x[k] = [...v];
  };
  for (const k of ['title', 'dataRange', 'timeZone', 'startedAt', 'detectedAt', 'workaround', 'cause', 'eta', 'nextUpdate', 'decision', 'owner', 'ticket', 'resolvedAt', 'corrected', 'correctRange', 'refresh'] as const) text1(k);
  oneOf('status', STATUSES);
  oneOf('severity', SEVERITIES);
  oneOf('problem', PROBLEMS);
  strings('assets');
  strings('audiences');
  if (s.causeKnown !== undefined) { if (typeof s.causeKnown === 'boolean') x.causeKnown = s.causeKnown; else bad.push('causeKnown'); }
  const defs = s.severityDefs as Record<string, unknown> | undefined;
  if (defs !== undefined) {
    if (!defs || typeof defs !== 'object' || !SEVERITIES.every((k) => typeof defs[k] === 'string' && (defs[k] as string).length <= MAX_TEXT)) bad.push('severityDefs');
    else x.severityDefs = { SEV1: defs.SEV1 as string, SEV2: defs.SEV2 as string, SEV3: defs.SEV3 as string };
  }
  const tl = s.timeline;
  if (tl !== undefined) {
    const ok = Array.isArray(tl) && tl.length <= MAX_LIST && tl.every((e) => e && typeof e === 'object' && typeof e.at === 'string' && typeof e.text === 'string' && e.at.length <= 40 && e.text.length <= MAX_TEXT);
    if (!ok) bad.push('timeline');
    else x.timeline = (tl as { at: string; text: string }[]).map((e) => ({ at: e.at, text: e.text }));
  }
  return bad.length ? { error: `This incident file has invalid fields: ${bad.join(', ')}. Nothing was loaded.` } : x;
}
