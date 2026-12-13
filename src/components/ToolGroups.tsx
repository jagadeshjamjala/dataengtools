import { useEffect, useState } from 'react';
import { moments, tools, toolUrl, type Tool } from '../registry';
import { getFavorites, toggleFavorite } from '../lib/prefs';
import Icon from './Icon';

/** Lab tools in one box per moment, with icon rows and each tool's example. Used on the home page and /lab/. */
export default function ToolGroups({ base }: { base: string }) {
  const [favs, setFavs] = useState<string[]>([]);
  useEffect(() => setFavs(getFavorites()), []);
  const groups = moments.map((m) => ({ ...m, list: tools.filter((t) => t.moment === m.id) })).filter((g) => g.list.length);
  const star = (id: string) => {
    toggleFavorite(id);
    setFavs(getFavorites());
  };
  return (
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
