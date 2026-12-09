import type { Tool } from '../registry';
import { toolUrl } from '../registry';

type Props = { tool: Tool; base: string; favorite?: boolean; onToggleFavorite?: () => void };

export default function ToolCard({ tool, base, favorite, onToggleFavorite }: Props) {
  const url = toolUrl(tool, base);
  return (
    <li className={`card${url ? '' : ' soon'}`}>
      <h3>
        {url ? <a href={url}>{tool.name}</a> : <span aria-disabled="true">{tool.name}</span>}
        {!url && <span className="badge">Soon</span>}
        {tool.href && url && <span className="badge">External</span>}
      </h3>
      <p>{tool.oneLiner}</p>
      {url && onToggleFavorite && (
        <button type="button" className="star" aria-pressed={favorite} aria-label={`Favorite ${tool.name}`} onClick={onToggleFavorite}>
          {favorite ? '★' : '☆'}
        </button>
      )}
    </li>
  );
}
