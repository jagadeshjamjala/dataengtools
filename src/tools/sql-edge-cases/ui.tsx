import { useEffect, useId, useRef, useState } from 'react';
import type { ToolUIProps } from '../../components/ToolMount';
import type { Dataset } from './logic/data';
import type { Case, Investigation, Result } from './logic/investigate';
import { toMarkdown } from './logic/report';
import { RULES, type Severity } from './logic/rules';
import { EXAMPLE_DDL, EXAMPLE_SQL } from './fixtures/example';

const BASE = import.meta.env.BASE_URL;
const SEVERITIES: Severity[] = ['high', 'medium', 'low', 'info'];
type Engine = { state: 'loading'; pct: number } | { state: 'ready' } | { state: 'error'; error: string };
type Done = Exclude<Investigation, { error: string }>;
type Mods = { engine: typeof import('./engine'); investigate: typeof import('./logic/investigate') };

export default function SqlEdgeCases({ initialInput }: ToolUIProps) {
  const id = useId();
  const [sql, setSql] = useState(initialInput?.text ?? '');
  const [ddl, setDdl] = useState('');
  const [seed, setSeed] = useState(1);
  const [engine, setEngine] = useState<Engine>({ state: 'loading', pct: 0 });
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Investigation | null>(null);
  const [copied, setCopied] = useState('');
  const [ready, setReady] = useState(false);
  const mods = useRef<Mods | null>(null);
  const run = useRef(0);

  useEffect(() => {
    setReady(true);
    let live = true;
    (async () => {
      try {
        const [engineMod, investigateMod, mismatch] = await Promise.all([import('./engine'), import('./logic/investigate'), import('../mismatch/engine')]);
        mods.current = { engine: engineMod, investigate: investigateMod };
        await engineMod.start(BASE, (pct) => live && setEngine({ state: 'loading', pct }));
        await mismatch.keepOffline(BASE).catch(() => {}); // the same engine files, cached for offline use
        if (live) setEngine({ state: 'ready' });
      } catch (e) {
        if (live) setEngine({ state: 'error', error: `The SQL engine didn't load: ${(e as Error).message}` });
      }
    })();
    return () => { live = false; };
  }, []);

  const go = async (q = sql, d = ddl, s = seed) => {
    if (!mods.current) return;
    const mine = ++run.current;
    setBusy(true);
    setResult(null);
    const today = new Date().toISOString().slice(0, 10);
    const r = await mods.current.investigate.investigate(q, d, s, today, mods.current.engine.browserDb(BASE)).catch((e) => ({ error: String((e as Error).message ?? e) }));
    if (mine !== run.current) return;
    setResult(r);
    setBusy(false);
  };
  const stop = async () => {
    run.current++;
    await mods.current?.engine.cancel();
    setBusy(false);
    setResult({ error: 'Stopped. The next run starts a fresh engine.' });
  };

  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
    } catch {
      setCopied('Copy failed: your browser blocked clipboard access.');
    }
  };

  return (
    <div className="lm se" data-ready={ready || undefined}>
      <label htmlFor={`${id}-sql`} className="lm-label">SELECT query (DuckDB syntax; WITH / CTEs welcome)</label>
      <textarea id={`${id}-sql`} rows={12} spellCheck={false} value={sql} onChange={(e) => setSql(e.target.value)} placeholder="SELECT … FROM orders …" />
      <details className="lm-ddl" open={!!ddl}>
        <summary>Table definitions (optional: CREATE TABLE statements set the column types)</summary>
        <textarea aria-label="Table definitions" rows={6} spellCheck={false} value={ddl} onChange={(e) => setDdl(e.target.value)} />
      </details>
      <p className="lm-actions">
        <label htmlFor={`${id}-seed`}>Seed</label>
        <input id={`${id}-seed`} type="number" min="1" max="999999" value={seed} onChange={(e) => setSeed(Math.max(1, Math.floor(Number(e.target.value)) || 1))} className="se-seed" />
        <button type="button" className="btn primary" disabled={engine.state !== 'ready' || busy || !sql.trim()} onClick={() => go()}>Try to break it</button>
        <button type="button" className="btn" disabled={engine.state !== 'ready' || busy} onClick={() => { setSql(EXAMPLE_SQL); setDdl(EXAMPLE_DDL); void go(EXAMPLE_SQL, EXAMPLE_DDL, seed); }}>Try an example</button>
        <button type="button" className="btn" disabled={!result || 'error' in result} onClick={() => result && !('error' in result) && copy(toMarkdown(result), 'Copied the report (rules, table and column names, row counts; not your query text).')}>Copy report as Markdown</button>
        <span role="status" className="muted">{copied}</span>
      </p>
      <p role="status" className="muted">
        {engine.state === 'loading' && `Loading the SQL engine… ${Math.round(engine.pct * 100)}%`}
        {engine.state === 'ready' && !busy && 'SQL engine ready. Your query runs here, on made-up data, with files and network switched off.'}
        {busy && <>Running… <button type="button" className="btn" onClick={stop}>Cancel</button></>}
      </p>
      {engine.state === 'error' && <p role="alert">✕ {engine.error}</p>}
      {result && 'error' in result && <p role="alert">✕ {result.error}</p>}
      {result && !('error' in result) && <ReportView r={result} />}

      <details className="et-known">
        <summary>The {RULES.length} risk categories</summary>
        <ul>{RULES.map((r) => <li key={r.id}>{r.id} {r.title}</li>)}</ul>
        <p className="muted">
          Only one SELECT (with CTEs) is accepted: DuckDB's own parser refuses anything else, and the query runs in a separate engine with external access off and its settings locked.
          Table and column types come from your CREATE TABLE statements, or are guessed from names and how the query uses them.
          A result that changes on an edge case is something to check, not a bug: whether it's wrong depends on what the query is meant to do.
          Not yet: three-part names (db.schema.table), table functions such as read_csv, and dialects other than DuckDB.
        </p>
      </details>
    </div>
  );
}

function ReportView({ r }: { r: Done }) {
  const [shown, setShown] = useState<Set<Severity>>(new Set(SEVERITIES));
  const found = new Set(r.cases.map((c) => c.risk.rule));
  const count = (s: Severity) => r.cases.filter((c) => c.risk.severity === s).length;
  return (
    <section aria-label="Edge cases" aria-live="polite">
      <h2>{r.cases.length ? `${r.cases.length} risk${r.cases.length > 1 ? 's' : ''} to test` : 'No risky patterns found'}</h2>
      {r.unsupported.length > 0 && <p role="alert">Not supported here: {r.unsupported.join('; ')}. Results may be incomplete.</p>}
      {r.guessed.length > 0 && <p className="muted">Types guessed from names and usage: {r.guessed.join(', ')}. Add CREATE TABLE statements to set them.</p>}
      <details>
        <summary>Base data and result ({'error' in r.base ? 'the query failed' : `${r.base.rows.length} row${r.base.rows.length === 1 ? '' : 's'}`})</summary>
        <DataView d={r.data} />
        <ResultView label="Result on the base data" res={r.base} />
      </details>
      {r.cases.length > 0 && (
        <fieldset className="lm-source">
          <legend>Show severity</legend>
          {SEVERITIES.map((s) => (
            <label key={s} className="bp-check">
              <input type="checkbox" checked={shown.has(s)} onChange={(e) => setShown((x) => { const n = new Set(x); if (e.target.checked) n.add(s); else n.delete(s); return n; })} />
              {s} ({count(s)})
            </label>
          ))}
        </fieldset>
      )}
      <ol className="lm-findings">{r.cases.filter((c) => shown.has(c.risk.severity)).map((c, i) => <CaseView key={i} c={c} base={r.base} />)}</ol>
      <p className="muted">Not found in this query: {RULES.filter((x) => !found.has(x.id)).map((x) => `${x.id} ${x.title}`).join('; ') || 'none'}.</p>
    </section>
  );
}

function CaseView({ c, base }: { c: Case; base: Result }) {
  const r = c.risk;
  return (
    <li className={`lm-finding sev-${r.severity === 'info' ? 'low' : r.severity}`}>
      <div className="lm-head">
        <strong>{r.title}</strong>
        <span className="tag">{r.rule}</span>
        <span className="tag certain">{r.severity}</span>
        {r.line && <span className="tag">line {r.line}</span>}
        {c.result && <span className="tag">{c.changed ? '≠ result changed' : '= same result'}</span>}
      </div>
      <p>{r.detail}</p>
      <p className="muted">{r.why}</p>
      <p><strong>Fix:</strong> {r.fix}</p>
      {c.change && c.result && (
        <details>
          <summary>Edge case: {c.change}</summary>
          <div className="se-compare">
            <ResultView label="Base data" res={base} />
            <ResultView label="With the edge case" res={c.result} />
          </div>
          {c.data && <details><summary>Edge-case data</summary><DataView d={c.data} /></details>}
        </details>
      )}
    </li>
  );
}

function Grid({ columns, rows, caption }: { columns: string[]; rows: (string | number | boolean | null)[][]; caption: string }) {
  return (
    <div className="se-grid">
      <table className="bp-table">
        <caption>{caption}</caption>
        <thead><tr>{columns.map((c, i) => <th key={i} scope="col">{c}</th>)}</tr></thead>
        <tbody>{rows.map((row, i) => <tr key={i}>{row.map((v, j) => <td key={j}>{v === null ? <em className="muted">NULL</em> : v === '' ? <em className="muted">(empty string)</em> : String(v)}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

function ResultView({ label, res }: { label: string; res: Result }) {
  if ('error' in res) return <p><strong>{label}:</strong> the query fails: {res.error}</p>;
  return <Grid caption={`${label}: ${res.rows.length} row${res.rows.length === 1 ? '' : 's'}`} columns={res.columns} rows={res.rows} />;
}

function DataView({ d }: { d: Dataset }) {
  return <>{[...d.values()].map((t) => <Grid key={t.key} caption={`${t.schema ? `${t.schema}.` : ''}${t.name} (${t.rows.length} rows)`} columns={t.columns.map((c) => `${c.name} ${c.type}`)} rows={t.rows} />)}</>;
}
