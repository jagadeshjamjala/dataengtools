import { useEffect, useMemo, useState } from 'react';
import { config } from '../config';
import { moments, toolById, tools, toolUrl } from '../registry';
import { detect } from '../lib/detect';
import { getFavorites, toggleFavorite } from '../lib/prefs';
import PasteBox, { type PasteValue } from './PasteBox';
import ToolCard from './ToolCard';
import ToolMount, { hasUI } from './ToolMount';

export default function Home({ base }: { base: string }) {
  const [input, setInput] = useState<PasteValue>({ text: '', files: [] });
  const [opened, setOpened] = useState<string | null>(null);
  const [favs, setFavs] = useState<string[]>([]);
  const suggestions = useMemo(() => detect(input), [input]);
  const hasInput = input.text.trim() !== '' || input.files.length > 0;

  useEffect(() => {
    setFavs(getFavorites());
    // Back button closes a tool opened in place.
    const onPop = () => setOpened(null);
    addEventListener('popstate', onPop);
    return () => removeEventListener('popstate', onPop);
  }, []);

  const choose = (id: string) => {
    const tool = toolById(id)!;
    const url = toolUrl(tool, base)!;
    if (tool.href || !hasUI(id)) return void (location.href = url); // hosted elsewhere: can't receive input
    // Hand the input over in memory: same page, no reload. The URL carries only the tool id.
    history.pushState(null, '', url);
    setOpened(id);
    scrollTo(0, 0);
  };

  if (opened) return <ToolMount toolId={opened} initialInput={input} />;

  return (
    <>
      <h1>{config.tagline}</h1>
      <PasteBox value={input} onChange={setInput} />
      {hasInput && (
        <section aria-live="polite" className="suggest">
          {suggestions.length ? (
            <>
              <h2>Suggested</h2>
              <ol>
                {suggestions.map((s, i) => {
                  const tool = toolById(s.toolId)!;
                  const live = !!toolUrl(tool, base);
                  return (
                    <li key={i}>
                      {live ? (
                        <button type="button" className="btn primary" onClick={() => choose(tool.id)}>
                          Open {tool.name}
                        </button>
                      ) : (
                        <span className="btn disabled" aria-disabled="true">
                          {tool.name} <span className="badge">Soon</span>
                        </span>
                      )}{' '}
                      <span className="muted">{s.reason}</span>
                    </li>
                  );
                })}
              </ol>
            </>
          ) : (
            <p className="muted">Nothing specific recognized. Every tool is listed below.</p>
          )}
        </section>
      )}
      {moments.map((m) => {
        const list = tools.filter((t) => t.moment === m.id);
        return (
          list.length > 0 && (
            <section key={m.id} aria-labelledby={`m-${m.id}`}>
              <h2 id={`m-${m.id}`}>{m.label}</h2>
              <ul className="cards">
                {list.map((t) => (
                  <ToolCard
                    key={t.id}
                    tool={t}
                    base={base}
                    favorite={favs.includes(t.id)}
                    onToggleFavorite={() => {
                      toggleFavorite(t.id);
                      setFavs(getFavorites());
                    }}
                  />
                ))}
              </ul>
            </section>
          )
        );
      })}
    </>
  );
}
