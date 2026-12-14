import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { ToolUIProps } from '../../components/ToolMount';
import type { Report } from './logic/analyze';
import { DEFAULT_OPTIONS, RULES, type Dimension, type Finding, type Options, type Severity } from './logic/checks';
import { generate, TARGETS, type Target } from './logic/codegen';
import { DEFAULT_COMPARE, type CompareOptions } from './logic/compare';
import type { ColumnProfile, Numeric } from './logic/profile';
import { scopeLine, toJson, toMarkdown } from './logic/report';
import { describe, parseRules, RULE_KINDS, rulesToJson, suggestRules, type Rule, type RuleKind, type RuleResult } from './logic/rules';
import { BASELINE, BASELINE_NAME, EXAMPLE, EXAMPLE_NAME, RELATED, RELATED_NAME } from './fixtures/example';
import type { Slot } from './dq.worker';

const BASE = import.meta.env.BASE_URL;
const MAX_BYTES = 50 * 1024 * 1024;
const SEVERITIES: Severity[] = ['high', 'medium', 'low', 'info'];
const fmt = (n: number) => n.toLocaleString('en-US');
const num = (x: number) => (Number.isInteger(x) ? fmt(x) : Number(x.toPrecision(6)).toLocaleString('en-US', { maximumFractionDigits: 6 }));
const pct = (n: number, d: number) => (d ? `${((n / d) * 100).toFixed(1)}%` : '0%');
type State = { state: 'idle' | 'busy' | 'done' } | { state: 'error'; error: string };
type Files = { main: string; baseline: string; related: string[] };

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
  const [files, setFiles] = useState<Files>({ main: '', baseline: '', related: [] });
  const [status, setStatus] = useState<State>({ state: 'idle' });
  const [report, setReport] = useState<Report | null>(null);
  const [rules, setRules] = useState<Rule[]>([]);
  const [options, setOptions] = useState<Options>(DEFAULT_OPTIONS);
  const [compare, setCompare] = useState<CompareOptions>(DEFAULT_COMPARE);
  const [copied, setCopied] = useState('');
  const [ready, setReady] = useState(false);
  const [seq, setSeq] = useState(0);
  const remount = useRef(false);
  const run = useRef({ options, compare, rules });
  run.current = { options, compare, rules };

  const startWorker = useCallback(() => {
    worker.current?.terminate();
    const w = new Worker(new URL('./dq.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e) => {
      const d = e.data;
      if (d.error) return setStatus({ state: 'error', error: d.error });
      if ('failed' in d) return download(`failed_rows.csv`, d.failed, 'text/csv');
      setReport(d.report);
      if (remount.current) { setSeq((n) => n + 1); remount.current = false; }
      setStatus({ state: 'done' });
    };
    worker.current = w;
  }, []);

  const post = (m: object) => worker.current!.postMessage({ ...m, ...run.current });
  const load = (slot: Slot, name: string, body: { text: string } | { table: unknown }) => {
    if (slot === 'main') { remount.current = true; setReport(null); }
    setStatus({ state: 'busy' });
    setFiles((f) => (slot === 'related' ? { ...f, related: [...f.related.filter((x) => x !== name), name] } : { ...f, [slot]: name }));
    post({ type: 'load', slot, name, ...body });
  };
  const remove = (slot: Slot, name: string) => {
    setFiles((f) => (slot === 'related' ? { ...f, related: f.related.filter((x) => x !== name) } : { ...f, [slot]: '' }));
    post({ type: 'remove', slot, name });
  };

  async function choose(slot: Slot, f: File | undefined) {
    if (!f) return;
    if (f.size > MAX_BYTES) {
      setStatus({ state: 'error', error: `${f.name} is ${Math.round(f.size / 1048576)} MB. This tool reads files up to 50 MB in the browser. Check an extract instead.` });
      return;
    }
    if (!/\.parquet$/i.test(f.name)) return load(slot, f.name, { text: await f.text() });
    setStatus({ state: 'busy' });
    try {
      const m = await import('../mismatch/engine'); // DuckDB-Wasm, self-hosted; only for Parquet
      load(slot, f.name, { table: await m.loadTable(BASE, f) });
    } catch (e) {
      setStatus({ state: 'error', error: `Couldn't read the Parquet file: ${(e as Error).message}` });
    }
  }

  useEffect(() => {
    startWorker();
    setReady(true);
    const f = initialInput?.files?.[0];
    if (f) void choose('main', f);
    else if (initialInput?.text) load('main', 'pasted.csv', { text: initialInput.text });
    return () => worker.current?.terminate();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Rules and thresholds re-run on the files the worker already holds.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    if (files.main) post({ type: 'run' });
  }, [rules, options, compare]); // eslint-disable-line react-hooks/exhaustive-deps

  const example = () => {
    setRules([]);
    load('main', EXAMPLE_NAME, { text: EXAMPLE });
    load('baseline', BASELINE_NAME, { text: BASELINE });
    load('related', RELATED_NAME, { text: RELATED });
  };

  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
    } catch {
      setCopied('Copy failed: your browser blocked clipboard access.');
    }
  };

  const slotInput = (slot: Slot, label: string, hint: string) => (
    <div className="paste mm-drop" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void choose(slot, e.dataTransfer.files[0]); }}>
      <label htmlFor={`${id}-${slot}`}>{label}</label>
      <input id={`${id}-${slot}`} type="file" accept=".csv,.tsv,.psv,.txt,.json,.ndjson,.jsonl,.parquet" onChange={(e) => { void choose(slot, e.target.files?.[0]); e.target.value = ''; }} />
      {slot === 'main' && <p className="muted">{files.main || 'Drop a file here.'}</p>}
      {slot === 'baseline' && (files.baseline ? <p>{files.baseline} <button type="button" className="btn ghost" onClick={() => remove('baseline', files.baseline)}>Remove</button></p> : <p className="muted">{hint}</p>)}
      {slot === 'related' && (files.related.length ? <ul>{files.related.map((n) => <li key={n}>{n} <button type="button" className="btn ghost" aria-label={`Remove ${n}`} onClick={() => remove('related', n)}>Remove</button></li>)}</ul> : <p className="muted">{hint}</p>)}
    </div>
  );

  return (
    <div className="lm dq" data-ready={ready || undefined}>
      {slotInput('main', 'Data file (CSV, TSV, JSON, NDJSON or Parquet, up to 50 MB)', '')}
      <div className="mm-files">
        {slotInput('baseline', 'Baseline (optional): an earlier load of the same data', 'Compares row counts and each column\'s distribution.')}
        {slotInput('related', 'Related files (optional): tables this one points at', 'Checks that keys like customer_id exist there.')}
      </div>

      <div className="lm-actions">
        <button type="button" className="btn" onClick={example}>Try an example</button>
        <button type="button" className="btn primary" disabled={!report} onClick={() => report && copy(toMarkdown(report), 'Copied the report (column names, counts and row numbers, no cell values).')}>Copy report as Markdown</button>
        <span role="status" className="muted">{copied}</span>
      </div>

      <details className="lm-ddl">
        <summary>Thresholds</summary>
        <div className="bp-form">
          <fieldset>
            <legend>Checks</legend>
            <label htmlFor={`${id}-null`}>"High share of empty values" from (%)</label>
            <input id={`${id}-null`} type="number" min="1" max="100" value={Math.round(options.nullShare * 100)} onChange={(e) => setOptions((o) => ({ ...o, nullShare: Math.min(1, Math.max(0.01, Number(e.target.value) / 100 || 0.5)) }))} />
            <label htmlFor={`${id}-iqr`}>Outliers beyond this many IQRs</label>
            <input id={`${id}-iqr`} type="number" min="1" max="10" step="0.5" value={options.outlierK} onChange={(e) => setOptions((o) => ({ ...o, outlierK: Math.max(1, Number(e.target.value) || 3) }))} />
          </fieldset>
          <fieldset>
            <legend>Against the baseline</legend>
            <label htmlFor={`${id}-count`}>Row count change above (%)</label>
            <input id={`${id}-count`} type="number" min="1" max="1000" value={Math.round(compare.countChange * 100)} onChange={(e) => setCompare((c) => ({ ...c, countChange: Math.max(0.01, Number(e.target.value) / 100 || 0.2) }))} />
            <label htmlFor={`${id}-psi`}>Distribution change: PSI above</label>
            <input id={`${id}-psi`} type="number" min="0.05" max="5" step="0.05" value={compare.psi} onChange={(e) => setCompare((c) => ({ ...c, psi: Math.max(0.05, Number(e.target.value) || 0.25) }))} />
          </fieldset>
        </div>
      </details>

      {status.state === 'busy' && (
        <p role="status">Checking… <button type="button" className="btn" onClick={() => { startWorker(); setFiles({ main: '', baseline: '', related: [] }); setReport(null); setStatus({ state: 'error', error: 'Stopped. Choose the files again.' }); }}>Cancel</button></p>
      )}
      {status.state === 'error' && <p role="alert">✕ {status.error}</p>}
      {report && (
        <>
          <RulesView r={report} rules={rules} setRules={setRules} related={files.related} onFailed={(rule) => worker.current!.postMessage({ type: 'failed', rule })} onCopy={copy} file={files.main} />
          <ReportView key={seq} r={report} />
        </>
      )}

      <details className="et-known">
        <summary>The {RULES.length} checks</summary>
        <ul>{RULES.map((r) => <li key={r.id}>{r.id} {r.title} ({r.dimension})</li>)}</ul>
        <p className="muted">
          Findings are observations about the data, not failures of your business rules; your rules are. "Confirmed" means the data proves it; "check" means it often signals a problem.
          CSV records with the wrong number of fields are skipped and counted (CSV Autopsy explains them). Over 500,000 rows, the first 500,000 are checked and the report says so.
          Rules are kept only while this page is open: download them as JSON to reuse them.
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
      <h2>Observations: {r.name}</h2>
      <dl className="lm-compare">
        <dt>Size</dt><dd>{fmt(r.rows)} rows, {r.columns} columns</dd>
        <dt>Scope</dt><dd>{scopeLine(r)}</dd>
        {r.baseline && <><dt>Baseline</dt><dd>{r.baseline.name}: {fmt(r.baseline.rows)} rows</dd></>}
        {r.related.length > 0 && <><dt>Related</dt><dd>{r.related.map((x) => `${x.name} (${fmt(x.rows)} rows)`).join(', ')}{r.relations.length ? `; keys checked: ${r.relations.map((x) => `${x.column} → ${x.file}.${x.relatedColumn}`).join(', ')}` : ''}</dd></>}
        {r.malformed > 0 && <><dt>Skipped</dt><dd>{fmt(r.malformed)} record(s) with the wrong number of fields (CSV Autopsy explains them)</dd></>}
      </dl>

      <h2>{r.findings.length ? `${r.findings.length} observation${r.findings.length > 1 ? 's' : ''}` : 'No observations'}</h2>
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
      {r.notEvaluated.length > 0 && <p className="muted">Not evaluated: {r.notEvaluated.map((n) => `${n.rule} ${n.title} (${n.why})`).join('; ')}.</p>}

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

function RulesView({ r, rules, setRules, related, onFailed, onCopy, file }: {
  r: Report; rules: Rule[]; setRules: (f: (x: Rule[]) => Rule[]) => void; related: string[]; onFailed: (rule: Rule) => void; onCopy: (t: string, w: string) => void; file: string;
}) {
  const id = useId();
  const cols = r.profiles.map((p) => p.name);
  const [kind, setKind] = useState<RuleKind>('not_null');
  const [column, setColumn] = useState(cols[0] ?? '');
  const [arg, setArg] = useState({ min: '', max: '', values: '', pattern: '', file: related[0] ?? '', relCol: '' });
  const [weight, setWeight] = useState('1');
  const [critical, setCritical] = useState(false);
  const [target, setTarget] = useState<Target>('sql');
  const [table, setTable] = useState(() => file.replace(/\.[^.]+$/, '').replace(/[^A-Za-z0-9_]/g, '_') || 'your_table');
  const [msg, setMsg] = useState('');
  const sc = r.score;
  const code = rules.length ? generate(target, rules, file, table) : '';
  const nextId = () => `u${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

  const add = () => {
    const n = (s: string) => (s.trim() === '' || !Number.isFinite(Number(s)) ? undefined : Number(s));
    const rule: Rule = {
      id: nextId(), kind, column, weight: Math.min(100, Math.max(0.1, Number(weight) || 1)), critical,
      ...(kind === 'range' && { min: n(arg.min), max: n(arg.max) }),
      ...(kind === 'allowed' && { values: arg.values.split(/\r?\n|,/).map((v) => v.trim()).filter(Boolean) }),
      ...(kind === 'pattern' && { pattern: arg.pattern }),
      ...(kind === 'relationship' && { relatedFile: arg.file, relatedColumn: arg.relCol }),
    };
    setRules((x) => [...x, rule]);
  };
  const importRules = async (f?: File) => {
    if (!f) return;
    try {
      const list = parseRules(await f.text()).map((x) => ({ ...x, id: nextId() }));
      setRules((x) => [...x, ...list]);
      setMsg(`Added ${list.length} rule${list.length === 1 ? '' : 's'} from ${f.name}.`);
    } catch (e) {
      setMsg(`Couldn't read ${f.name}: ${(e as Error).message}.`);
    }
  };

  return (
    <section aria-label="Your rules">
      <h2>Your rules</h2>
      <p className="muted">Rules say what must be true for your business; a failing rule is a failure, unlike the observations below. Empty values pass every rule except "Not empty", as in dbt.</p>
      {rules.length > 0 && (
        <div className="dq-score">
          <p className="dq-big">{sc.score === null ? 'No score' : `${sc.score.toFixed(1)} / 100`}</p>
          <p>
            Coverage: {sc.evaluated} of {sc.total} rules evaluated (weight {num(sc.evaluatedWeight)} of {num(sc.totalWeight)}); rules that could not run are left out of the score.
            {sc.criticalFailures.length > 0 && <strong> ✕ {sc.criticalFailures.length} critical rule{sc.criticalFailures.length > 1 ? 's' : ''} failing: {sc.criticalFailures.map((x) => describe(x.rule)).join('; ')}.</strong>}
          </p>
          <p className="muted">Score = 100 × Σ(weight × share of rows passing) ÷ Σ(weights of evaluated rules). It is not a guarantee that the data can be trusted.</p>
        </div>
      )}
      {r.rules.length > 0 && <ol className="lm-findings">{r.rules.map((x) => <RuleView key={x.rule.id} x={x} onRemove={() => setRules((l) => l.filter((y) => y.id !== x.rule.id))} onFailed={() => onFailed(x.rule)} />)}</ol>}

      <div className="bp-form">
        <fieldset>
          <legend>Add a rule</legend>
          <label htmlFor={`${id}-kind`}>Check</label>
          <select id={`${id}-kind`} value={kind} onChange={(e) => setKind(e.target.value as RuleKind)}>
            {RULE_KINDS.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
          </select>
          <label htmlFor={`${id}-col`}>Column</label>
          <select id={`${id}-col`} value={column} onChange={(e) => setColumn(e.target.value)}>
            {cols.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          {kind === 'range' && <>
            <label htmlFor={`${id}-min`}>Minimum (empty = none)</label><input id={`${id}-min`} type="number" value={arg.min} onChange={(e) => setArg({ ...arg, min: e.target.value })} />
            <label htmlFor={`${id}-max`}>Maximum (empty = none)</label><input id={`${id}-max`} type="number" value={arg.max} onChange={(e) => setArg({ ...arg, max: e.target.value })} />
          </>}
          {kind === 'allowed' && <><label htmlFor={`${id}-vals`}>Allowed values (one per line or comma-separated; exact match)</label><textarea id={`${id}-vals`} rows={3} value={arg.values} onChange={(e) => setArg({ ...arg, values: e.target.value })} /></>}
          {kind === 'pattern' && <><label htmlFor={`${id}-pat`}>Pattern (regular expression, whole value)</label><input id={`${id}-pat`} value={arg.pattern} spellCheck={false} onChange={(e) => setArg({ ...arg, pattern: e.target.value })} /></>}
          {kind === 'relationship' && (related.length ? <>
            <label htmlFor={`${id}-rf`}>Related file</label>
            <select id={`${id}-rf`} value={arg.file} onChange={(e) => setArg({ ...arg, file: e.target.value })}>{related.map((f) => <option key={f}>{f}</option>)}</select>
            <label htmlFor={`${id}-rc`}>Column there</label><input id={`${id}-rc`} value={arg.relCol} spellCheck={false} onChange={(e) => setArg({ ...arg, relCol: e.target.value })} />
          </> : <p className="muted">Add a related file above first.</p>)}
          <label htmlFor={`${id}-w`}>Weight</label><input id={`${id}-w`} type="number" min="0.1" max="100" step="0.5" value={weight} onChange={(e) => setWeight(e.target.value)} />
          <label className="bp-check"><input type="checkbox" checked={critical} onChange={(e) => setCritical(e.target.checked)} /> Critical (always shown when it fails)</label>
          <button type="button" className="btn primary" disabled={!column || (kind === 'relationship' && (!arg.file || !arg.relCol))} onClick={add}>Add rule</button>
        </fieldset>
        <fieldset>
          <legend>Start from</legend>
          <button type="button" className="btn" onClick={() => { const s = suggestRules(r.profiles, r.relations).map((x) => ({ ...x, id: nextId() })); setRules((l) => [...l, ...s]); setMsg(s.length ? `Added ${s.length} suggested rule${s.length > 1 ? 's' : ''}: keys and relationships seen in the data.` : 'No key or relationship to suggest.'); }}>Suggest rules from the data</button>
          <label className="btn" data-no-workspace>Import rules (JSON)<input type="file" className="sr-only" accept=".json" onChange={(e) => { void importRules(e.target.files?.[0]); e.target.value = ''; }} /></label>
          <button type="button" className="btn" disabled={!rules.length} onClick={() => download('quality_rules.json', rulesToJson(rules), 'application/json')}>Download rules (JSON)</button>
          <button type="button" className="btn ghost" disabled={!rules.length} onClick={() => setRules(() => [])}>Remove all rules</button>
          <p role="status" className="muted">{msg}</p>
        </fieldset>
      </div>

      {rules.length > 0 && <>
        <h3>Keep these checks</h3>
        <div className="mm-mode" role="group" aria-label="Code for">
          {TARGETS.map((t) => <button key={t.id} type="button" className="btn" aria-pressed={target === t.id} onClick={() => setTarget(t.id)}>{t.name}</button>)}
        </div>
        {target === 'sql' && <p><label htmlFor={`${id}-table`}>Table name </label><input id={`${id}-table`} value={table} spellCheck={false} onChange={(e) => setTable(e.target.value)} /></p>}
        <pre className="bp-pre" tabIndex={0}><code>{code}</code></pre>
        <p className="lm-actions">
          <button type="button" className="btn" onClick={() => onCopy(code, `Copied the ${TARGETS.find((t) => t.id === target)!.name} checks.`)}>Copy code</button>
          {target === 'dbt' && <a href="https://docs.getdbt.com/reference/resource-properties/data-tests" target="_blank" rel="noopener noreferrer">dbt data tests docs</a>}
        </p>
      </>}
    </section>
  );
}

function RuleView({ x, onRemove, onFailed }: { x: RuleResult; onRemove: () => void; onFailed: () => void }) {
  const ok = x.evaluated && x.failed === 0;
  return (
    <li className={`lm-finding sev-${!x.evaluated ? 'low' : ok ? 'ok' : x.rule.critical ? 'high' : 'medium'}`}>
      <div className="lm-head">
        <strong>{describe(x.rule)}</strong>
        <span className="tag certain">{!x.evaluated ? 'not evaluated' : ok ? '✓ passes' : '✕ fails'}</span>
        <span className="tag">weight {x.rule.weight}</span>
        {x.rule.critical && <span className="tag">critical</span>}
      </div>
      <p>{x.evaluated ? `${fmt(x.failed)} of ${fmt(x.checked)} rows fail (${pct(x.failed, x.checked)}).` : `Not evaluated: ${x.reason}.`}</p>
      {x.failed > 0 && <p>Data rows: {x.rows.join(', ')}{x.failed > x.rows.length ? ', …' : ''}. Examples (on screen only): {x.examples.map((v, i) => <code key={i} className="dq-val">{v}</code>)}</p>}
      <p className="lm-actions">
        {x.failed > 0 && <button type="button" className="btn" onClick={onFailed}>Download failing rows (CSV)</button>}
        <button type="button" className="btn ghost" onClick={onRemove}>Remove rule</button>
      </p>
    </li>
  );
}
