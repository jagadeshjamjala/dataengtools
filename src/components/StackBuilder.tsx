import { useEffect, useId, useMemo, useState } from 'react';
import { buildStack, stackTools } from '../radar/logic/stack';
import { executions, licenseKinds, problems, type Execution, type Problem, type Profile } from '../radar/types';

type Props = { profiles: Profile[]; base: string };

export default function StackBuilder({ profiles, base }: Props) {
  const id = useId();
  const [jobs, setJobs] = useState<Problem[]>([]);
  const [openOnly, setOpenOnly] = useState(true);
  const [execution, setExecution] = useState<Execution | undefined>();
  const [chosen, setChosen] = useState<Partial<Record<Problem, string>>>({});
  const [copied, setCopied] = useState('');
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);

  const rows = useMemo(() => buildStack(jobs, profiles, { openOnly, execution }), [jobs, profiles, openOnly, execution]);
  // A swapped pick survives option changes only while it is still a candidate.
  const pick = (r: (typeof rows)[number]) => r.candidates.find((p) => p.id === chosen[r.job]) ?? r.candidates[0];
  const tools = stackTools(rows.map(pick));
  const toggle = (j: Problem) => setJobs(jobs.includes(j) ? jobs.filter((x) => x !== j) : [...jobs, j]);

  const copy = async () => {
    const lines = rows.map((r) => {
      const p = pick(r);
      return `- **${problems[r.job]}**: ${p ? `${p.name} (${p.license.name}, ${licenseKinds[p.license.kind]})` : 'no Radar tool matches these options'}`;
    });
    try {
      await navigator.clipboard.writeText(`### Data stack (from DE Tools Radar)\n\n${lines.join('\n')}\n\n_A starting point: check "When we wouldn't choose it" on each profile._\n`);
      setCopied('Copied as Markdown.');
    } catch {
      setCopied('Copy failed: your browser blocked clipboard access.');
    }
  };

  return (
    <div className="rd" data-ready={ready || undefined}>
      <fieldset className="rd-problems">
        <legend>My pipeline needs to…</legend>
        {(Object.entries(problems) as [Problem, string][]).map(([j, label]) => (
          <button key={j} type="button" className="chip" aria-pressed={jobs.includes(j)} onClick={() => toggle(j)}>
            {label}
          </button>
        ))}
      </fieldset>
      <div className="rd-controls">
        <label className="row">
          <input type="checkbox" checked={openOnly} onChange={(e) => setOpenOnly(e.target.checked)} /> Open source only
        </label>
        <label>
          Runs
          <select value={execution ?? ''} onChange={(e) => setExecution((e.target.value || undefined) as Execution | undefined)}>
            <option value="">Anywhere</option>
            {Object.entries(executions).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
      </div>

      {rows.length === 0 ? (
        <p className="muted">Pick the jobs your pipeline needs.</p>
      ) : (
        <section aria-live="polite" aria-label="Your stack">
          <h2>{tools.length} tool{tools.length === 1 ? '' : 's'} for {rows.length} job{rows.length === 1 ? '' : 's'}</h2>
          <p className="muted small">A starting point, not advice for your context: read "When we wouldn't choose it" on each profile.</p>
          <ol className="cards">
            {rows.map((r) => {
              const p = pick(r);
              return (
                <li key={r.job} className="card">
                  <h3>{problems[r.job]}</h3>
                  {p ? (
                    <>
                      <label htmlFor={`${id}-${r.job}`} className="small">Tool</label>{' '}
                      <select id={`${id}-${r.job}`} value={p.id} onChange={(e) => setChosen({ ...chosen, [r.job]: e.target.value })}>
                        {r.candidates.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </select>
                      <p className="small">
                        <a href={`${base}radar/${p.id}/`}>{p.name} profile</a> · {p.license.name} · {licenseKinds[p.license.kind]}
                      </p>
                      <p className="small">{p.whenNot}</p>
                    </>
                  ) : (
                    <p>No Radar tool matches these options. Try turning off "Open source only" or "Runs".</p>
                  )}
                </li>
              );
            })}
          </ol>
          <div className="lm-actions">
            <button type="button" className="btn primary" onClick={copy}>Copy as Markdown</button>
            <span role="status" className="muted">{copied}</span>
          </div>
        </section>
      )}
    </div>
  );
}
