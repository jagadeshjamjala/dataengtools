import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { ToolUIProps } from '../../components/ToolMount';
import type { Report } from './logic/analyze';
import { DEFAULT_OPTIONS, RULES, type Dimension, type Finding, type Severity } from './logic/checks';
import type { ColumnProfile, Numeric } from './logic/profile';
import { scopeLine, toJson, toMarkdown } from './logic/report';
import { EXAMPLE, EXAMPLE_NAME } from './fixtures/example';

const BASE = import.meta.env.BASE_URL;
const MAX_BYTES = 50 * 1024 * 1024;
const SEVERITIES: Severity[] = ['high', 'medium', 'low', 'info'];
const fmt = (n: number) => n.toLocaleString('en-US');
const num = (x: number) => (Number.isInteger(x) ? fmt(x) : Number(x.toPrecision(6)).toLocaleString('en-US', { maximumFractionDigits: 6 }));
const pct = (n: number, d: number) => (d ? `${((n / d) * 100).toFixed(1)}%` : '0%');
type State = { state: 'idle' | 'busy' | 'done' } | { state: 'error'; error: string };

function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function DataQuality({ initialInput }: ToolUIProps) {
  const id = useId();
  const worker = useRef<Worker | null>(null);
  const [name, setName] = useState('');
  const [status, setStatus] = useState<State>({ state: 'idle' });
  const [report, setReport] = useState<Report | null>(null);
  const [copied, setCopied] = useState('');
  const [ready, setReady] = useState(false);
  const [seq, setSeq] = useState(0);

  const startWorker = useCallback(() => {
    worker.current?.terminate();
    const w = new Worker(new URL('./dq.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e) => {
      if (e.data.error) setStatus({ state: 'error', error: e.data.error });
      else { setReport(e.data.report); setSeq((n) => n + 1); setStatus({ state: 'done' }); }
    };
    worker.current = w;
  }, []);

  const options = () => DEFAULT_OPTIONS();
  const runText = (text: string, n: string) => {
    setName(n);
    setReport(null);
    setStatus({ state: 'busy' });
    worker.current!.postMessage({ text, name: n, options: options() });
  };

  async function choose(f: File | undefined) {
    if (!f) return;
    setReport(null);
    if (f.size > MAX_BYTES) {
      setStatus({ state: 'error', error: `${f.name} is ${Math.round(f.size / 1048576)} MB. This tool reads files up to 50 MB in the browser. Check an extract instead.` });
      return;
    }
    if (!/\.parquet$/i.test(f.name)) return runText(await f.text(), f.name);
    setName(f.name);
    setStatus({ state: 'busy' });
    try {
      const m = await import('../mismatch/engine'); // DuckDB-Wasm, self-hosted; only for Parquet
      const table = await m.loadTable(BASE, f);
      worker.current!.postMessage({ table, options: options() });
    } catch (e) {
      setStatus({ state: 'error', error: `Couldn't read the Parquet file: ${(e as Error).message}` });
    }
  }

  useEffect(() => {
    startWorker();
    setReady(true);
    const f = initialInput?.files?.[0];
    if (f) void choose(f);
    else if (initialInput?.text) runText(initialInput.text, 'pasted.csv');
    return () => worker.current?.terminate();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
    } catch {
      setCopied('Copy failed: your browser blocked clipboard access.');
    }
  };

  return (
    <div className="lm dq" data-ready={ready || undefined}>
      <div className="paste mm-drop" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void choose(e.dataTransfer.files[0]); }}>
        <label htmlFor={`${id}-file`}>Data file (CSV, TSV, JSON, NDJSON or Parquet, up to 50 MB)</label>
        <input id={`${id}-file`} type="file" accept=".csv,.tsv,.psv,.txt,.json,.ndjson,.jsonl,.parquet" onChange={(e) => void choose(e.target.files?.[0])} />
        <p className="muted">{name || 'Drop a file here.'}</p>
      </div>

      <div className="lm-actions">
        <button type="button" className="btn" onClick={() => runText(EXAMPLE, EXAMPLE_NAME)}>Try an example</button>
        <button type="button" className="btn primary" disabled={!report} onClick={() => report && copy(toMarkdown(report), 'Copied the report (column names, counts and row numbers, no cell values).')}>Copy report as Markdown</button>
        <span role="status" className="muted">{copied}</span>
      </div>

      {status.state === 'busy' && (
        <p role="status">Checking… <button type="button" className="btn" onClick={() => { startWorker(); setStatus({ state: 'error', error: 'Stopped.' }); }}>Cancel</button></p>
      )}
      {status.state === 'error' && <p role="alert">✕ {status.error}</p>}
      {report && <ReportView key={seq} r={report} />}

      <details className="et-known">
        <summary>The {RULES.length} checks</summary>
        <ul>{RULES.map((r) => <li key={r.id}>{r.id} {r.title} ({r.dimension})</li>)}</ul>
        <p className="muted">
          Findings are observations about the data, not failures of your business rules. "Confirmed" means the data proves it; "check" means it often signals a problem.
          CSV records with the wrong number of fields are skipped and counted (CSV Autopsy explains them). Over 500,000 rows, the first 500,000 are checked and the report says so.
        </p>
      </details>
    </div>
  );
}

function ReportView({ r }: { r: Report }) {
  const [shown, setShown] = useState<Set<Severity>>(new Set(SEVERITIES));
  const [dim, setDim] = useState<Dimension | 'all'>('all');
  const count = (s: Severity) => r.findings.filter((f) => f.severity === s).length;
  const dims = [...new Set(r.findings.map((f) => f.dimension))];
  const visible = r.findings.filter((f) => shown.has(f.severity) && (dim === 'all' || f.dimension === dim));
  const base = r.name.replace(/\.[^.]+$/, '') || 'data';
  return (
    <section aria-live="polite" aria-label="Quality report">
      <h2>{r.name}</h2>
      <dl className="lm-compare">
        <dt>Size</dt><dd>{fmt(r.rows)} rows, {r.columns} columns</dd>
        <dt>Scope</dt><dd>{scopeLine(r)}</dd>
        {r.malformed > 0 && <><dt>Skipped</dt><dd>{fmt(r.malformed)} record(s) with the wrong number of fields (CSV Autopsy explains them)</dd></>}
      </dl>

      <h2>{r.findings.length ? `${r.findings.length} finding${r.findings.length > 1 ? 's' : ''}` : 'No findings'}</h2>
      <p className="muted">Observations about the data. Whether each is wrong depends on your business rules.</p>
      {r.findings.length > 0 && (
        <div className="bp-form">
          <fieldset className="lm-source">
            <legend>Show severity</legend>
            {SEVERITIES.map((s) => (
              <label key={s} className="bp-check">
                <input type="checkbox" checked={shown.has(s)} onChange={(e) => setShown((x) => { const n = new Set(x); if (e.target.checked) n.add(s); else n.delete(s); return n; })} />
                {s} ({count(s)})
              </label>
            ))}
          </fieldset>
          <fieldset>
            <legend>Dimension</legend>
            <label htmlFor="dq-dim" className="sr-only">Dimension</label>
            <select id="dq-dim" value={dim} onChange={(e) => setDim(e.target.value as Dimension | 'all')}>
              <option value="all">All</option>
              {dims.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </fieldset>
        </div>
      )}
      <ol className="lm-findings">{visible.map((f, i) => <FindingView key={f.rule + f.columns.join() + i} f={f} />)}</ol>
      <p className="muted">Not evaluated: {r.notEvaluated.map((n) => `${n.rule} ${n.title} (${n.why})`).join('; ')}.</p>

      <h2>Columns</h2>
      <div className="dq-cols">{r.profiles.map((p) => <ColumnView key={p.index} p={p} />)}</div>

      <h2>Download</h2>
      <p className="lm-actions">
        <button type="button" className="btn" onClick={() => download(`${base}.quality.md`, toMarkdown(r), 'text/markdown')}>Report (Markdown)</button>
        <button type="button" className="btn" onClick={() => download(`${base}.quality.json`, toJson(r), 'application/json')}>Findings (JSON)</button>
        <span className="muted">Both hold column names, counts and row numbers, never cell values.</span>
      </p>
    </section>
  );
}

function FindingView({ f }: { f: Finding }) {
  return (
    <li className={`lm-finding sev-${f.severity === 'info' ? 'low' : f.severity}`}>
      <div className="lm-head">
        <strong>{f.title}</strong>
        <span className="tag">{f.rule}</span>
        <span className="tag certain">{f.severity}</span>
        {f.status !== 'info' && <span className="tag">{f.status === 'suspected' ? 'check' : 'confirmed'}</span>}
      </div>
      <p>{f.detail}</p>
      <p className="muted">{f.why}</p>
      {f.fix && <p><strong>Fix:</strong> {f.fix}</p>}
      {(f.rows.length > 0 || f.examples.length > 0) && (
        <details>
          <summary>Where</summary>
          {f.rows.length > 0 && <p>Data rows (1 = first row after the header): {f.rows.join(', ')}{f.count > f.rows.length ? ', …' : ''}</p>}
          {f.examples.length > 0 && <p>Examples (on screen only): {f.examples.map((x, i) => <code key={i} className="dq-val">{x}</code>)}</p>}
        </details>
      )}
    </li>
  );
}

function ColumnView({ p }: { p: ColumnProfile }) {
  return (
    <details className="dq-col">
      <summary>
        <strong>{p.name}</strong> <span className="tag">{p.kind}</span> <span className="muted">{pct(p.nulls, p.rows)} empty · {fmt(p.distinct)} distinct</span>
      </summary>
      <dl className="lm-compare">
        <dt>Empty</dt><dd>{fmt(p.nulls)} of {fmt(p.rows)}{Object.keys(p.nullForms).length > 1 ? ` (${Object.entries(p.nullForms).map(([k, n]) => `${k || 'blank'} ${fmt(n)}`).join(', ')})` : ''}</dd>
        <dt>Distinct</dt><dd>{fmt(p.distinct)} ({fmt(p.singletons)} appear once)</dd>
        <dt>Length</dt><dd>{p.lengths.min} to {fmt(p.lengths.max)} characters, average {p.lengths.mean.toFixed(1)}</dd>
        {p.numeric && <><dt>Range</dt><dd>{num(p.numeric.min)} to {num(p.numeric.max)}; median {num(p.numeric.median)}, mean {num(p.numeric.mean)}, std dev {num(p.numeric.stddev)}</dd>
          <dt>Percentiles</dt><dd>5th {num(p.numeric.p5)} · 25th {num(p.numeric.q1)} · 75th {num(p.numeric.q3)} · 95th {num(p.numeric.p95)}</dd></>}
        {p.dates && <><dt>Range</dt><dd>{p.dates.min} to {p.dates.max}</dd><dt>Formats</dt><dd>{Object.entries(p.dates.formats).map(([k, n]) => `${k} ${fmt(n)}`).join(', ')}</dd></>}
        <dt>Most common</dt><dd>{p.top.map((t, i) => <span key={i}><code className="dq-val">{t.value}</code> {fmt(t.count)}{i < p.top.length - 1 ? ', ' : ''}</span>)}</dd>
        <dt>Shapes</dt><dd>{p.patterns.map((t, i) => <span key={i}><code>{t.pattern}</code> {fmt(t.count)}{i < p.patterns.length - 1 ? ', ' : ''}</span>)}</dd>
      </dl>
      {p.numeric && p.numeric.histogram.length > 1 && <Histogram n={p.numeric} name={p.name} />}
    </details>
  );
}

/** One series: bars in the accent colour, a native tooltip per bar, and the same numbers as a table. */
function Histogram({ n, name }: { n: Numeric; name: string }) {
  const W = 320, H = 90, gap = 2;
  const max = Math.max(...n.histogram.map((b) => b.count));
  const w = W / n.histogram.length;
  return (
    <figure className="dq-hist">
      <svg viewBox={`0 0 ${W} ${H + 16}`} role="img" aria-label={`Distribution of ${name}`}>
        <line x1="0" x2={W} y1={H} y2={H} className="dq-axis" />
        {n.histogram.map((b, i) => {
          const h = b.count ? Math.max(2, (b.count / max) * (H - 4)) : 0;
          return (
            <g key={i}>
              <rect x={i * w} y={0} width={w} height={H} fill="transparent"><title>{`${num(b.from)} to ${num(b.to)}: ${fmt(b.count)} values`}</title></rect>
              {h > 0 && <rect x={i * w + gap / 2} y={H - h} width={w - gap} height={h} rx="2" className="dq-bar" pointerEvents="none" />}
            </g>
          );
        })}
        <text x="0" y={H + 13} className="dq-tick">{num(n.min)}</text>
        <text x={W} y={H + 13} textAnchor="end" className="dq-tick">{num(n.max)}</text>
      </svg>
      <details>
        <summary>Distribution as a table</summary>
        <table className="bp-table">
          <thead><tr><th scope="col">From</th><th scope="col">To</th><th scope="col">Values</th></tr></thead>
          <tbody>{n.histogram.map((b, i) => <tr key={i}><td>{num(b.from)}</td><td>{num(b.to)}</td><td>{fmt(b.count)}</td></tr>)}</tbody>
        </table>
      </details>
    </figure>
  );
}
