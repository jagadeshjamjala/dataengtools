// Files the user loaded in this tab, so another tool can open them without choosing them again. In memory only:
// never written to storage, a URL or a log, and gone when the tab closes or reloads.
import { tools, type Tool } from '../registry';

export type Entry = { id: number; file: File; from: string; note?: string };

let entries: Entry[] = [];
let next = 1;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
const same = (a: File, b: File) => a.name === b.name && a.size === b.size && a.lastModified === b.lastModified;

/** Adds files (a file already held is kept once, with its first origin). */
export function remember(files: ArrayLike<File>, from: string, note?: string): void {
  let added = false;
  for (const file of Array.from(files)) {
    if (entries.some((e) => same(e.file, file) && e.note === note)) continue;
    entries = [...entries, { id: next++, file, from, note }];
    added = true;
  }
  if (added) emit();
}
export const forget = (id: number) => { entries = entries.filter((e) => e.id !== id); emit(); };
export const clear = () => { entries = []; emit(); };
export const list = () => entries;
export const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

const ext = (name: string) => name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? '';
/** The tool takes this file (by extension). */
export const accepts = (t: Tool, name: string) => !!t.accepts?.exts.includes(ext(name));
/** Tools other than the current one that can open all of these files at once. */
export const targets = (files: { name: string }[], current: string): Tool[] =>
  !files.length ? [] : tools.filter((t) => t.id !== current && t.status === 'live' && !t.href && t.accepts && files.length >= (t.accepts.min ?? 1) && files.length <= t.accepts.max && files.every((f) => accepts(t, f.name)));
