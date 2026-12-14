import { lazy, Suspense, useEffect, useState, useSyncExternalStore, type ComponentType, type SyntheticEvent } from 'react';
import { config } from '../config';
import { toolById, toolUrl } from '../registry';
import type { PasteInput } from '../lib/detect';
import { addRecent } from '../lib/prefs';
import { clear, forget, list, remember, subscribe, targets } from '../lib/workspace';
import ToolShell from './ToolShell';

export type ToolUIProps = { initialInput?: PasteInput & { files?: File[] } };

// Each in-repo tool's UI is src/tools/<id>/ui.tsx with a default export; adding a folder registers it here.
const loaders = import.meta.glob<{ default: ComponentType<ToolUIProps> }>('../tools/*/ui.tsx');
const uis = Object.fromEntries(
  Object.entries(loaders).map(([path, load]) => [path.split('/').at(-2)!, lazy(load)]),
);

export const hasUI = (id: string) => id in uis;

// What each history entry opened, so Back reopens the previous tool with the same files. In memory only.
const opened = new Map<number, { id: string; input?: ToolUIProps['initialInput'] }>();
let step = 0;

export default function ToolMount({ toolId, initialInput }: { toolId: string } & ToolUIProps) {
  const [cur, setCur] = useState({ id: toolId, input: initialInput, n: 0 });
  useEffect(() => addRecent(cur.id), [cur.id]);
  useEffect(() => {
    if (initialInput?.files?.length) remember(initialInput.files, toolId);
    opened.set(0, { id: toolId, input: initialInput });
    if (!history.state?.tool) history.replaceState({ ...history.state, tool: toolId, n: 0 }, '');
    const onPop = () => {
      const s = history.state as { tool?: string; n?: number } | null;
      const o = s?.n !== undefined ? opened.get(s.n) : undefined;
      if (o) setCur({ id: o.id, input: o.input, n: s!.n! });
    };
    addEventListener('popstate', onPop);
    return () => removeEventListener('popstate', onPop);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const t = toolById(cur.id);
    if (t) document.title = `${t.name} · ${config.name}`;
    // The page's static "Related open-source tools" belongs to the tool the page was opened for.
    const rel = document.querySelector<HTMLElement>('section.related');
    if (rel) rel.hidden = cur.id !== toolId;
  }, [cur.id, toolId]);

  const tool = toolById(cur.id);
  if (!tool) return null;
  const UI = uis[cur.id];
  const open = (id: string, files: File[]) => {
    const n = ++step;
    const input = { files };
    opened.set(n, { id, input });
    history.pushState({ tool: id, n }, '', toolUrl(toolById(id)!, import.meta.env.BASE_URL)!);
    setCur({ id, input, n });
    scrollTo(0, 0);
  };
  // Files the user picks or drops anywhere in the tool join the tab's workspace (marked inputs excepted).
  const capture = (e: SyntheticEvent) => {
    const el = e.target as HTMLInputElement;
    if (el.type === 'file' && el.files?.length && !el.closest('[data-no-workspace]')) remember(el.files, cur.id);
  };
  const drop = (e: React.DragEvent) => { if (e.dataTransfer.files.length) remember(e.dataTransfer.files, cur.id); };

  return (
    <ToolShell tool={tool}>
      <Workspace current={cur.id} onOpen={open} />
      <div onChangeCapture={capture} onDropCapture={drop}>
        {UI ? (
          <Suspense fallback={<p role="status">Loading…</p>}>
            <UI key={cur.n} initialInput={cur.input} />
          </Suspense>
        ) : (
          <p>This tool isn't built yet.</p>
        )}
      </div>
    </ToolShell>
  );
}

function Workspace({ current, onOpen }: { current: string; onOpen: (id: string, files: File[]) => void }) {
  const entries = useSyncExternalStore(subscribe, list, () => []);
  const [off, setOff] = useState<Set<number>>(new Set());
  if (!entries.length) return null;
  const picked = entries.filter((e) => !off.has(e.id));
  const to = targets(picked.map((e) => e.file), current);
  const kb = (n: number) => (n < 1048576 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1048576).toFixed(1)} MB`);
  return (
    <details className="ws" open>
      <summary>Files in this tab ({entries.length}): open them in another tool without choosing them again</summary>
      <ul>
        {entries.map((e) => (
          <li key={e.id}>
            <label className="bp-check">
              <input type="checkbox" checked={!off.has(e.id)} onChange={(x) => setOff((s) => { const n = new Set(s); if (x.target.checked) n.delete(e.id); else n.add(e.id); return n; })} />
              {e.file.name}
            </label>{' '}
            <span className="muted">{kb(e.file.size)}, from {toolById(e.from)?.name ?? e.from}{e.note ? `, ${e.note}` : ''}</span>{' '}
            <button type="button" className="btn ghost" aria-label={`Forget ${e.file.name}`} onClick={() => forget(e.id)}>Forget</button>
          </li>
        ))}
      </ul>
      <p className="lm-actions">
        {to.length ? to.map((t) => <button key={t.id} type="button" className="btn" onClick={() => onOpen(t.id, picked.map((e) => e.file))}>Open in {t.name}</button>)
          : <span className="muted">{picked.length ? 'No other tool opens this selection (some take one file, some exactly two).' : 'Tick the files to open.'}</span>}
        <button type="button" className="btn ghost" onClick={clear}>Forget all</button>
      </p>
      <p className="muted small">Kept in this tab's memory only. Nothing is stored or uploaded; closing or reloading the tab clears it.</p>
    </details>
  );
}
