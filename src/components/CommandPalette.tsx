import { useEffect, useMemo, useRef, useState } from 'react';
import { tools, toolUrl, type Tool } from '../registry';
import { addRecent, getFavorites, getRecents, rankTools, searchTools } from '../lib/prefs';
import { profiles } from '../radar';
import { searchProfiles } from '../radar/logic/search';

export function openTool(tool: Tool, base: string) {
  const url = toolUrl(tool, base);
  if (!url) return;
  addRecent(tool.id);
  location.href = url;
}

export default function CommandPalette({ base }: { base: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [prefs, setPrefs] = useState<{ fav: string[]; rec: string[] }>({ fav: [], rec: [] });

  const results = useMemo(() => searchTools(rankTools(tools, prefs.fav, prefs.rec), query), [query, prefs]);
  // Radar profiles appear after Lab tools, only once something is typed.
  const radar = useMemo(() => (query.trim() ? searchProfiles(profiles, { q: query }) : []), [query]);
  const n = results.length + radar.length;
  const activeId = active < results.length ? results[active] && `opt-${results[active].id}` : radar[active - results.length] && `opt-radar-${radar[active - results.length].id}`;
  const go = (i: number) => (i < results.length ? openTool(results[i], base) : (location.href = `${base}radar/${radar[i - results.length].id}/`));

  const open = () => {
    setPrefs({ fav: getFavorites(), rec: getRecents() });
    setQuery('');
    setActive(0);
    dialog.current?.showModal();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (dialog.current?.open) dialog.current.close();
        else open();
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (n) setActive((i) => (i + (e.key === 'ArrowDown' ? 1 : n - 1)) % n);
    } else if (e.key === 'Enter' && active < n) {
      e.preventDefault();
      go(active);
    }
  };

  return (
    <>
      <button type="button" className="btn ghost" onClick={open} aria-keyshortcuts="Control+K Meta+K">
        Search tools <kbd>Ctrl K</kbd>
      </button>
      <dialog ref={dialog} className="palette" aria-label="Search tools" onClick={(e) => e.target === dialog.current && dialog.current.close()}>
        <input
          autoFocus
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-activedescendant={activeId || undefined}
          aria-label="Search tools"
          placeholder="Search tools…"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
        />
        <ul id="palette-list" role="listbox" aria-label="Tools">
          {results.map((t, i) => {
            const live = !!toolUrl(t, base);
            return (
              <li
                key={t.id}
                id={`opt-${t.id}`}
                role="option"
                aria-selected={i === active}
                aria-disabled={!live}
                className={i === active ? 'active' : undefined}
                onMouseMove={() => setActive(i)}
                onClick={() => openTool(t, base)}
              >
                <strong>{t.name}</strong>
                {prefs.fav.includes(t.id) && <span className="badge">Favorite</span>}
                {!live && <span className="badge">Soon</span>}
                <span className="muted"> {t.oneLiner}</span>
              </li>
            );
          })}
          {radar.map((p, j) => (
            <li
              key={`radar-${p.id}`}
              id={`opt-radar-${p.id}`}
              role="option"
              aria-selected={results.length + j === active}
              className={results.length + j === active ? 'active' : undefined}
              onMouseMove={() => setActive(results.length + j)}
              onClick={() => go(results.length + j)}
            >
              <strong>{p.name}</strong>
              <span className="badge">Radar</span>
              <span className="muted"> {p.problem}</span>
            </li>
          ))}
          {!n && <li className="muted">No tools match.</li>}
        </ul>
      </dialog>
    </>
  );
}
