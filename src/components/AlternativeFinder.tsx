import { useEffect, useId, useMemo, useState } from 'react';
import { knownTools } from '../radar/known';
import { findAlternatives } from '../radar/logic/alternatives';
import { isStale } from '../radar/logic/search';
import { licenseKinds, problems, type Profile } from '../radar/types';

type Props = { profiles: Profile[]; base: string; today: string; suggestUrl: string };

export default function AlternativeFinder({ profiles, base, today, suggestUrl }: Props) {
  const id = useId();
  const [toolId, setToolId] = useState('');
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  const tool = useMemo(() => knownTools.find((t) => t.id === toolId) ?? profiles.find((p) => p.id === toolId), [toolId, profiles]);
  const results = useMemo(() => (tool ? findAlternatives(tool, profiles) : []), [tool, profiles]);

  return (
    <div className="rd" data-ready={ready || undefined}>
      <div className="rd-controls">
        <label htmlFor={`${id}-tool`}>
          I use
          <select id={`${id}-tool`} value={toolId} onChange={(e) => setToolId(e.target.value)}>
            <option value="">Pick a tool</option>
            <optgroup label="Commercial and cloud tools">
              {knownTools.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </optgroup>
            <optgroup label="Tools in the Radar">
              {profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </optgroup>
          </select>
        </label>
      </div>
      <p className="muted small">
        Not listed? <a href={`${base}radar/`}>Pick the job you need on the Radar</a>, or <a href={suggestUrl}>suggest a tool</a>.
      </p>

      {tool && (
        <section aria-live="polite" aria-label="Alternatives">
          <h2>{results.length ? `${results.length} Radar tool${results.length > 1 ? 's' : ''} for the same jobs` : 'No Radar tool does these jobs yet'}</h2>
          <p>
            {tool.name} is used to: {tool.solves.map((s) => problems[s]).join('; ')}.{' '}
            <span className="muted">Doing the same job doesn't make a tool a drop-in replacement: read what each one replaces or complements.</span>
          </p>
          <ul className="cards">
            {results.map(({ profile: p, covers }) => (
              <li key={p.id} className="card">
                <h3><a href={`${base}radar/${p.id}/`}>{p.name}</a></h3>
                <p className="small"><strong>Covers {covers.length} of {tool.solves.length}:</strong> {covers.map((s) => problems[s]).join('; ')}</p>
                <p>{p.replaceOrComplement}</p>
                <p className="small">
                  {p.license.name} · {licenseKinds[p.license.kind]}
                  {isStale(p.verified, today) && <span className="badge">May be out of date</span>}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
