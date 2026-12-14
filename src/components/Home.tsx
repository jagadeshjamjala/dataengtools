import { useEffect, useMemo, useState } from 'react';
import { config } from '../config';
import { moments, toolById, tools, toolUrl, type Tool } from '../registry';
import { detect } from '../lib/detect';
import { getFavorites, getRecents } from '../lib/prefs';
import Icon from './Icon';
import PasteBox, { type PasteValue } from './PasteBox';
import ToolGroups from './ToolGroups';
import ToolMount, { hasUI } from './ToolMount';

export default function Home({ base, radarCount }: { base: string; radarCount: number }) {
  const [input, setInput] = useState<PasteValue>({ text: '', files: [] });
  const [opened, setOpened] = useState<string | null>(null);
  const suggestions = useMemo(() => detect(input), [input]);
  const hasInput = input.text.trim() !== '' || input.files.length > 0;
  const [mineIds, setMineIds] = useState<string[]>([]);
  useEffect(() => setMineIds([...new Set([...getFavorites(), ...getRecents()])]), []);
  const mine = mineIds.map(toolById).filter((t): t is Tool => !!t && !!toolUrl(t, base)).slice(0, 6);
  const groups = moments.map((m) => ({ ...m, list: tools.filter((t) => t.moment === m.id) })).filter((g) => g.list.length);

  useEffect(() => {
    // Back to the home entry closes a tool opened in place (tool-to-tool steps are ToolMount's).
    const onPop = () => { if (!history.state?.tool) setOpened(null); };
    addEventListener('popstate', onPop);
    return () => removeEventListener('popstate', onPop);
  }, []);

  const choose = (id: string) => {
    const tool = toolById(id)!;
    const url = toolUrl(tool, base)!;
    if (tool.href || !hasUI(id)) return void (location.href = url); // hosted elsewhere: can't receive input
    // Hand the input over in memory: same page, no reload. The URL carries only the tool id.
    history.pushState({ tool: id, n: 0 }, '', url);
    setOpened(id);
    scrollTo(0, 0);
  };

  if (opened) return <ToolMount toolId={opened} initialInput={input} />;

  return (
    <div className="home">
      <nav className="home-side" aria-label="Browse">
        <p className="side-h">Lab</p>
        <ul>
          {groups.map((g) => (
            <li key={g.id}>
              <a href={`#m-${g.id}`} className={`m-${g.id}`}>
                <span className="ico"><Icon name={g.id} size={16} /></span>
                <span className="grow">{g.label}</span>
                <span className="muted small">{g.list.length}</span>
              </a>
            </li>
          ))}
        </ul>
        <p className="side-h">Radar</p>
        <ul>
          <li><a href={`${base}radar/`}>All {radarCount} tools</a></li>
          <li><a href={`${base}radar/alternatives/`}>Alternative Finder</a></li>
          <li><a href={`${base}radar/stack/`}>Stack Builder</a></li>
        </ul>
      </nav>
      <div className="home-main">
      <h1>{config.tagline}</h1>
      <p className="lead">{config.description}</p>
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
      {mine.length > 0 && (
        <section className="mine" aria-label="Your tools">
          <span className="muted small">Your tools</span>
          {mine.map((t) => <a key={t.id} className="pill" href={toolUrl(t, base)!}>{t.name}</a>)}
        </section>
      )}
      <ToolGroups base={base} />
      </div>
    </div>
  );
}
