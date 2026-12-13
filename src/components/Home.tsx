import { useEffect, useMemo, useState } from 'react';
import { config } from '../config';
import { moments, toolById, tools, toolUrl, type Tool } from '../registry';
import { detect } from '../lib/detect';
import { getFavorites, getRecents, toggleFavorite } from '../lib/prefs';
import Icon from './Icon';
import PasteBox, { type PasteValue } from './PasteBox';
import ToolMount, { hasUI } from './ToolMount';

export default function Home({ base, radarCount }: { base: string; radarCount: number }) {
  const [input, setInput] = useState<PasteValue>({ text: '', files: [] });
  const [opened, setOpened] = useState<string | null>(null);
  const suggestions = useMemo(() => detect(input), [input]);
  const hasInput = input.text.trim() !== '' || input.files.length > 0;
  const [favs, setFavs] = useState<string[]>([]);
  const [recents, setRecents] = useState<string[]>([]);
  useEffect(() => {
    setFavs(getFavorites());
    setRecents(getRecents());
  }, []);
  const mine = [...new Set([...favs, ...recents])].map(toolById).filter((t): t is Tool => !!t && !!toolUrl(t, base)).slice(0, 6);
  const groups = moments.map((m) => ({ ...m, list: tools.filter((t) => t.moment === m.id) })).filter((g) => g.list.length);
  const star = (id: string) => {
    toggleFavorite(id);
    setFavs(getFavorites());
  };

  useEffect(() => {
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
      <div className="cats">
        {groups.map((g) => (
          <section key={g.id} id={`m-${g.id}`} className={`cat m-${g.id}`} aria-labelledby={`h-${g.id}`}>
            <div className="cat-head">
              <span className="ico solid"><Icon name={g.id} size={16} /></span>
              <h2 id={`h-${g.id}`}>{g.label}</h2>
              <span className="muted small">{g.list.length}</span>
            </div>
            <ul>
              {g.list.map((t) => <ToolRow key={t.id} t={t} url={toolUrl(t, base)} favorite={favs.includes(t.id)} onStar={() => star(t.id)} />)}
            </ul>
          </section>
        ))}
      </div>
      </div>
    </div>
  );
}

function ToolRow({ t, url, favorite, onStar }: { t: Tool; url: string | null; favorite: boolean; onStar: () => void }) {
  return (
    <li className={`trow${url ? '' : ' soon'}`}>
      <span className="ico"><Icon name={t.id} /></span>
      <div className="trow-body">
        <h3>
          {url ? <a href={url}>{t.name}</a> : <span aria-disabled="true">{t.name}</span>}
          {!url && <span className="badge">Soon</span>}
          {t.href && url && <span className="badge">External</span>}
        </h3>
        <p className="muted">{t.oneLiner}</p>
        {t.sample && <code className="sample">{t.sample}</code>}
      </div>
      {url && (
        <button type="button" className="star" aria-pressed={favorite} aria-label={`Favorite ${t.name}`} onClick={onStar}>
          {favorite ? '★' : '☆'}
        </button>
      )}
    </li>
  );
}
