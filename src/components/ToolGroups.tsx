import { useEffect, useState } from 'react';
import { moments, tools } from '../registry';
import { getFavorites, toggleFavorite } from '../lib/prefs';
import ToolCard from './ToolCard';

/** Lab tools as cards, grouped by moment. Used on the home page and /lab/. */
export default function ToolGroups({ base, level = 2 }: { base: string; level?: 2 | 3 }) {
  const [favs, setFavs] = useState<string[]>([]);
  useEffect(() => setFavs(getFavorites()), []);
  const H = `h${level}` as 'h2' | 'h3';
  return moments.map((m) => {
    const list = tools.filter((t) => t.moment === m.id);
    return (
      list.length > 0 && (
        <section key={m.id} aria-labelledby={`m-${m.id}`}>
          <H id={`m-${m.id}`}>{m.label}</H>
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
  });
}
