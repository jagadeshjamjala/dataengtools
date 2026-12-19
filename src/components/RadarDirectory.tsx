import { useEffect, useMemo, useState } from 'react';
import { categories, difficulties, executions, licenseKinds, problems, type Problem, type Profile } from '../radar/types';
import { isStale, searchProfiles, type Filters } from '../radar/logic/search';

type Props = { profiles: Profile[]; base: string; today: string };

const selects = [
  ['category', 'Category', categories],
  ['difficulty', 'Difficulty', difficulties],
  ['license', 'License', licenseKinds],
  ['execution', 'Runs', executions],
] as const;

export default function RadarDirectory({ profiles, base, today }: Props) {
  const [f, setF] = useState<Filters>({ q: '' });
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  const results = useMemo(() => searchProfiles(profiles, f), [profiles, f]);
  const filtered = f.q !== '' || !!f.problem || selects.some(([k]) => f[k]);

  return (
    <div className="rd" data-ready={ready || undefined}>
      <div className="rd-controls rd-want">
        <label>
          I want to…
          <select value={f.problem ?? ''} onChange={(e) => setF({ ...f, problem: (e.target.value || undefined) as Problem | undefined })}>
            <option value="">Anything</option>
            {(Object.entries(problems) as [Problem, string][]).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="rd-controls" role="search">
        <label>
          Search
          <input type="search" value={f.q} placeholder="Tool, category or problem" onChange={(e) => setF({ ...f, q: e.target.value })} />
        </label>
        {selects.map(([key, label, options]) => (
          <label key={key}>
            {label}
            <select value={f[key] ?? ''} onChange={(e) => setF({ ...f, [key]: e.target.value || undefined })}>
              <option value="">Any</option>
              {Object.entries(options).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </label>
        ))}
        {filtered && (
          <button type="button" className="btn" onClick={() => setF({ q: '' })}>
            Clear
          </button>
        )}
      </div>
      <p aria-live="polite" className="muted">
        {results.length} of {profiles.length} tools
      </p>
      <ul className="cards">
        {results.map((p) => (
          <li key={p.id} className="card">
            <h2>
              <a href={`${base}radar/${p.id}/`}>{p.name}</a>
            </h2>
            <p className="muted small">{categories[p.category]}</p>
            <p>{p.problem}</p>
            <p className="small">
              {difficulties[p.difficulty]} · {p.license.name} · {licenseKinds[p.license.kind]}
              {isStale(p.verified, today) && <span className="badge">May be out of date</span>}
            </p>
          </li>
        ))}
      </ul>
      {!results.length && <p>No tools match. Try fewer filters, or <a href={`${base}radar/`}>see all</a>.</p>}
    </div>
  );
}
