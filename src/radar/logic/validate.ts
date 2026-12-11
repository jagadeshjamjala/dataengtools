import { categories, difficulties, executions, interfaces, licenseKinds, problems, type Profile } from '../types';

const https = (u: unknown) => typeof u === 'string' && /^https:\/\/[^\s]+$/.test(u);
const text = (s: unknown) => typeof s === 'string' && s.trim().length >= 10;

/** Problems with a profile, as messages. Empty means valid. Runs at build time, so a bad profile fails the build. */
export function validate(p: Partial<Profile>, fileId?: string, today = new Date().toISOString().slice(0, 10)): string[] {
  const e: string[] = [];
  const need = (ok: boolean, msg: string) => ok || e.push(msg);
  need(typeof p.id === 'string' && /^[a-z0-9-]+$/.test(p.id), 'id must be lowercase letters, digits and dashes');
  if (fileId !== undefined) need(p.id === fileId, `id "${p.id}" must match the file name "${fileId}"`);
  need(typeof p.name === 'string' && p.name.length > 0, 'name is required');
  need(!!p.category && p.category in categories, 'category must be one of the listed categories');
  for (const k of ['website', 'repo', 'docs'] as const) need(https(p[k]), `${k} must be an https URL`);
  for (const k of ['problem', 'replaceOrComplement', 'useCase', 'tryFirst', 'whenNot'] as const) need(text(p[k]), `${k} is required`);
  need(!!p.difficulty && p.difficulty in difficulties, 'difficulty is required');
  need(Array.isArray(p.interfaces) && p.interfaces.length > 0 && p.interfaces.every((x) => x in interfaces), 'interfaces: at least one');
  need(Array.isArray(p.execution) && p.execution.length > 0 && p.execution.every((x) => x in executions), 'execution: at least one');
  need(Array.isArray(p.solves) && p.solves.every((x) => x in problems), 'solves: only listed problems');
  const l = p.license;
  if (!l) e.push('license is required');
  else {
    need(typeof l.name === 'string' && l.name.length > 0, 'license.name is required');
    need(https(l.file), 'license.file must link to the actual license file');
    need(typeof l.osiApproved === 'boolean' && typeof l.freeEdition === 'boolean', 'license.osiApproved and license.freeEdition are required');
    need(!!l.kind && l.kind in licenseKinds, 'license.kind is required');
    // A free tier or source-available license is never shown as open source.
    need(!l.osiApproved || l.kind === 'permissive' || l.kind === 'copyleft', 'license.osiApproved conflicts with license.kind');
    need(text(l.commercial) || l.commercial === 'None.', 'license.commercial is required');
    need(typeof l.restrictions === 'string' && l.restrictions.length > 0, 'license.restrictions is required ("None." if none)');
  }
  need(typeof p.verified === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.verified) && p.verified <= today, 'verified must be a past YYYY-MM-DD date');
  need(Array.isArray(p.sources) && p.sources.length > 0 && p.sources.every(https), 'sources: at least one https URL');
  return e;
}
