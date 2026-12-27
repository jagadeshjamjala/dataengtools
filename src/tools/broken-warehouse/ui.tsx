import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import type { ToolUIProps } from '../../components/ToolMount';
import { readPractice, writePractice } from '../../lib/prefs';
import { toolById, toolUrl } from '../../registry';
import { causes, type CauseId } from '../../practice/causes';
import { build, causesRight, MAX_SHOWN, runUser, schemaOf, submit, type Built, type Run, type Verdict } from '../../practice/lab/lab';
import { readLabProgress, scenarioById, scenarios, type LabProgress } from '../../practice/lab/scenarios';
import { open, Timeout, TIME_LIMIT_MS, type Lab } from './engine';

const BASE = import.meta.env.BASE_URL;
const KEY = 'det:lab';
const EXAMPLE = 'SELECT *\nFROM orders\nLIMIT 10;';
const n0 = (n: number) => n.toLocaleString('en-US');

export default function BrokenWarehouse(_: ToolUIProps) {
  const id = useId();
  const lab = useRef<Lab | null>(null);
  const [sid, setSid] = useState(scenarios[0].id);
  const s = scenarioById(sid)!;
  const [step, setStep] = useState('Starting');
  const [built, setBuilt] = useState<Built | null>(null);
  const [schema, setSchema] = useState<Built['schema']>([]);
  const [loadMs, setLoadMs] = useState(0);
  const [sql, setSql] = useState(''); // in memory only: never stored
  const [run, setRun] = useState<(Run & { ms: number }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [hints, setHints] = useState(0);
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [picked, setPicked] = useState<CauseId[]>([]);
  const [followUp, setFollowUp] = useState<boolean | null>(null);
  const [gaveUp, setGaveUp] = useState(false);
  const [progress, setProgress] = useState<LabProgress>({});

  const load = async (scenarioId: string, why = '') => {
    const sc = scenarioById(scenarioId)!;
    setBuilt(null);
    setNote(why);
    const t0 = performance.now();
    try {
      const l = await open(BASE, (p) => setStep(`Loading DuckDB (${Math.round(p * 100)}%)`));
      lab.current = l;
      const b = await build(sc, l.db, setStep);
      await l.lockdown();
      setLoadMs(performance.now() - t0);
      setSchema(b.schema);
      setBuilt(b);
    } catch (e) {
      setError(`The warehouse could not be built: ${String((e as Error).message ?? e).split('\n')[0]}`);
    }
  };
  useEffect(() => {
    setProgress(readLabProgress(readPractice(KEY)));
    void load(sid);
    return () => { void lab.current?.close(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const record = (outcome: 'solved' | 'gave-up') => {
    if (progress[sid] === 'solved') return;
    const next = { ...progress, [sid]: outcome };
    setProgress(next);
    writePractice(KEY, next);
  };
  const choose = (next: string) => {
    if (next === sid || busy || !built) return;
    setSid(next); setRun(null); setHints(0); setVerdict(null); setPicked([]); setFollowUp(null); setGaveUp(false); setError('');
    void load(next);
  };
  /** Runs one database step; a query past the limit has terminated the worker, so the warehouse is rebuilt. */
  const guarded = async (f: (l: Lab, b: Built) => Promise<void>) => {
    if (!lab.current || !built || busy) return;
    setBusy(true); setError(''); setNote('');
    try { await f(lab.current, built); } catch (e) {
      if (e instanceof Timeout) { setRun(null); await load(sid, `Stopped after ${TIME_LIMIT_MS / 1000} seconds. The warehouse was rebuilt from the seed, so every table is back to the start.`); }
      else setError(String((e as Error).message ?? e).split('\n')[0]);
    } finally { setBusy(false); }
  };
  const go = () => guarded(async (l) => {
    if (!sql.trim()) return setNote('Write a query first, or try the example.');
    const t0 = performance.now();
    const r = await runUser(sql, l.db);
    setRun({ ...r, ms: performance.now() - t0 });
    if (r.changed) setSchema(await schemaOf(l.db));
  });
  const grade = () => guarded(async (l, b) => {
    const v = await submit(sql, s, b, l.db);
    setVerdict(v);
    setFollowUp(null);
  });
  const reset = () => { if (!busy && built) { setRun(null); void load(sid, 'Reset: every table is back to the start.'); } };
  const keys = (e: KeyboardEvent) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void go(); } };
  const copy = async () => {
    if (!run) return;
    const text = [run.columns, ...run.rows].map((r) => r.map((v) => v ?? 'NULL').join('\t')).join('\n');
    try { await navigator.clipboard.writeText(text); setNote(`Copied ${n0(run.rows.length)} rows (tab-separated).`); } catch { setNote('Copy failed: your browser blocked clipboard access.'); }
  };
  const check = () => {
    const ok = causesRight(picked, s);
    setFollowUp(ok);
    if (ok) record('solved');
  };
  const giveUp = () => { setGaveUp(true); record('gave-up'); };
  const many = s.followUp.answer.length > 1;
  const finished = followUp === true || gaveUp;
  const tool = toolById(causes[s.realTool].tool);
  const toolHref = tool && toolUrl(tool, BASE);

  return (
    <div className="lm bw" data-ready={built ? true : undefined}>
      <div className="mm-mode bw-pick" role="group" aria-label="Scenario">
        {scenarios.map((x) => (
          <button key={x.id} type="button" className="btn" aria-pressed={x.id === sid} disabled={busy || !built} onClick={() => choose(x.id)}>
            {progress[x.id] === 'solved' ? '✓ ' : ''}{x.title} <span>({x.level}{progress[x.id] === 'solved' ? ', solved' : progress[x.id] === 'gave-up' ? ', gave up' : ''})</span>
          </button>
        ))}
      </div>

      {!built && !error && <p role="status" className="bw-loading">Building the warehouse: {step}…</p>}
      {error && <p role="alert">✕ {error}</p>}

      {built && (
        <div className="bw-grid">
          <aside className="bw-side">
            <h2>{s.title}</h2>
            <blockquote className="db-story">{s.brief(built.facts)}</blockquote>
            <p><strong>Your task:</strong> {s.task}</p>
            <h3>Tables</h3>
            <p className="muted">Northwind Coffee Supply (invented), 2026, times in UTC. Built in {(loadMs / 1000).toFixed(1)} s.</p>
            <ul className="bw-schema">
              {schema.map((t) => (
                <li key={t.name}>
                  <details>
                    <summary><code>{t.name}</code> <span className="muted">{t.kind === 'view' ? 'view' : `${n0(t.rows)} rows`}</span></summary>
                    <ul>{t.columns.map(([c, ty]) => <li key={c}><code>{c}</code> <span className="muted">{ty}</span></li>)}</ul>
                  </details>
                </li>
              ))}
            </ul>
          </aside>

          <section className="bw-main" aria-label="SQL">
            <label htmlFor={`${id}-sql`}>SQL (DuckDB). Ctrl/Cmd+Enter runs it.</label>
            <textarea id={`${id}-sql`} rows={9} spellCheck={false} value={sql} onChange={(e) => setSql(e.target.value)} onKeyDown={keys} />
            <div className="lm-actions">
              <button type="button" className="btn primary" disabled={busy} onClick={go}>Run</button>
              <button type="button" className="btn" disabled={busy} onClick={grade}>Submit answer</button>
              <button type="button" className="btn" onClick={() => setSql(EXAMPLE)}>Try an example</button>
              <button type="button" className="btn" disabled={hints >= 3} onClick={() => setHints((h) => h + 1)}>{hints === 0 ? 'Hint' : hints < 3 ? `Next hint (${hints + 1} of 3)` : 'No more hints'}</button>
              <button type="button" className="btn" disabled={busy} onClick={reset}>Reset database</button>
              <button type="button" className="btn ghost" disabled={gaveUp} onClick={giveUp}>Give up</button>
              <span role="status" className="muted">{busy ? 'Running…' : note}</span>
            </div>
            {hints > 0 && <ol className="bw-hints">{s.hints.slice(0, hints).map((h) => <li key={h}>{h}</li>)}</ol>}

            {verdict && (
              <div className={`lm-finding ${verdict.ok ? 'sev-ok' : 'sev-medium'}`} role="status">
                {verdict.ok ? <strong>✓ Correct.</strong> : <><strong>✕ Not yet.</strong> {verdict.message}</>}
              </div>
            )}
            {verdict?.ok && !gaveUp && (
              <fieldset className="bw-follow">
                <legend>{s.followUp.question}</legend>
                {s.followUp.options.map((c) => (
                  <label key={c}>
                    <input type={many ? 'checkbox' : 'radio'} name={`${id}-cause`} checked={picked.includes(c)} disabled={followUp === true}
                      onChange={(e) => setPicked(many ? (e.target.checked ? [...picked, c] : picked.filter((x) => x !== c)) : [c])} />
                    {' '}{causes[c].label}
                  </label>
                ))}
                <div className="lm-actions">
                  <button type="button" className="btn" disabled={followUp === true || !picked.length} onClick={check}>Check</button>
                  {followUp === false && <span role="status">✕ Not quite{many ? ': both must be right' : ''}. Try again.</span>}
                </div>
              </fieldset>
            )}
            {finished && (
              <section className="lm-finding sev-ok" aria-labelledby={`${id}-done`}>
                <h3 id={`${id}-done`}>{followUp === true ? '✓ Solved' : 'The answer'}</h3>
                <p>{s.explanation}</p>
                {gaveUp && <><h4>Reference query</h4><pre className="db-sql">{s.answer.referenceSql}</pre></>}
                {toolHref && <p>The real tool for this: <a href={toolHref}>{tool!.name}</a> ({causes[s.realTool].label.toLowerCase()}).</p>}
              </section>
            )}
            <section className="bw-results" aria-label="Results">
              {run && (
                <>
                  <div className="lm-actions">
                    <p className="muted">
                      {run.changed && !run.columns.length ? 'Done.' : `${n0(run.total)} row${run.total === 1 ? '' : 's'}${run.total > MAX_SHOWN ? `, showing the first ${n0(MAX_SHOWN)}` : ''}`} · {Math.round(run.ms)} ms
                    </p>
                    {run.columns.length > 0 && <button type="button" className="btn" onClick={copy}>Copy results</button>}
                  </div>
                  {run.columns.length > 0 && (
                    <div className="db-table bw-table" role="region" aria-label="Query results" tabIndex={0}>
                      <table>
                        <thead><tr>{run.columns.map((c, i) => <th key={i} scope="col">{c}</th>)}</tr></thead>
                        <tbody>{run.rows.map((r, i) => <tr key={i}>{r.map((v, j) => <td key={j}>{v === null ? <span className="muted">NULL</span> : v}</td>)}</tr>)}</tbody>
                      </table>
                    </div>
                  )}
                </>
              )}
            </section>
          </section>
        </div>
      )}
    </div>
  );
}
