import { useEffect, useId, useRef, useState } from 'react';
import type { ToolUIProps } from '../../components/ToolMount';
import type { Table } from '../mismatch/logic/types';
import { configJson, findingsFile, reportMarkdown } from './logic/export';
import { randomSecret } from './logic/keyed';
import { remember } from '../../lib/workspace';
import type { ColRef, Config, Preserve } from './logic/mask';
import { METHODS, PROFILES, SENSITIVE, type Profile } from './logic/methods';
import { conflicts, DEFAULT_PRESERVE, METHOD_OK, PRESERVE, type ColumnInfo } from './logic/plan';
import { pythonScript, type FileFormat } from './logic/python';
import { STATUS_ORDER, type Check, type Status } from './logic/verify';
import { CUSTOMERS_CSV, ORDERS_CSV } from './fixtures/example';

const MAX_BYTES = 50 * 1024 * 1024;
type Cell = string | null;
type FileSummary = { name: string; rows: number; malformed: number; columns: string[]; format: FileFormat; preview: Cell[][] };
type Summary = { files: FileSummary[]; info: ColumnInfo[] };
type Done = { checks: Check[]; notes: string[]; preview: { columns: string[]; rows: Cell[][] }[] };
const MARK: Record<Status, string> = { failed: '✕', changed: '≠', preserved: '✓', 'not evaluated': '–' };

function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function DataMasking({ initialInput }: ToolUIProps) {
  const id = useId();
  const worker = useRef<Worker | null>(null);
  const pending = useRef<((d: Record<string, unknown>) => void) | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [config, setConfig] = useState<Config | null>(null);
  const [profile, setProfile] = useState<Profile>('debugging');
  const [preserve, setPreserve] = useState<Preserve[]>(DEFAULT_PRESERVE);
  const [secret, setSecret] = useState('');
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<Done | null>(null);
  const [copied, setCopied] = useState('');
  const [ready, setReady] = useState(false);

  const start = () => {
    worker.current?.terminate();
    const w = new Worker(new URL('./mask.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e) => { const r = pending.current; pending.current = null; r?.(e.data); };
    worker.current = w;
  };
  // One request at a time; the buttons are disabled while busy.
  const call = (m: object) => new Promise<Record<string, unknown>>((resolve) => { pending.current = resolve; worker.current!.postMessage(m); });
  const step = async <T,>(m: object, key: string): Promise<T | null> => {
    setBusy(true);
    setError('');
    const d = await call(m);
    setBusy(false);
    if (d.error) { setError(String(d.error)); return null; }
    return d[key] as T;
  };
  const resuggest = async (p = profile, keep = preserve) => {
    const c = await step<Config>({ type: 'suggest', profile: p, preserve: keep }, 'config');
    if (c) setConfig(c);
    setDone(null);
  };
  const loadAll = async (list: { name: string; text: string }[]) => {
    let s: Summary | null = null;
    for (const f of list) s = (await step<Summary>({ type: 'load', ...f }, 'summary')) ?? s;
    if (s) { setSummary(s); await resuggest(); }
  };
  const choose = async (fl: ArrayLike<File> | null) => {
    const list: { name: string; text: string }[] = [];
    for (const f of Array.from(fl ?? [])) {
      if (f.size > MAX_BYTES) { setError(`${f.name} is ${Math.round(f.size / 1048576)} MB. This tool reads files up to 50 MB.`); continue; }
      if (/\.parquet$/i.test(f.name)) { setError(`${f.name}: Parquet isn't supported here yet; export it as CSV.`); continue; }
      list.push({ name: f.name, text: await f.text() });
    }
    await loadAll(list);
  };
  const remove = async (i: number) => {
    const s = await step<Summary>({ type: 'remove', index: i }, 'summary');
    if (s) { setSummary(s); if (s.files.length) await resuggest(); else { setConfig(null); setDone(null); } }
  };
  const reset = () => { pending.current = null; setBusy(false); start(); setSummary(null); setConfig(null); setDone(null); setError(''); };

  useEffect(() => {
    start();
    setReady(true);
    if (initialInput?.files?.length) void choose(initialInput.files as unknown as File[]);
    else if (initialInput?.text) void loadAll([{ name: 'pasted.csv', text: initialInput.text }]);
    return () => worker.current?.terminate();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const example = async () => { await step({ type: 'clear' }, 'summary'); setSummary(null); setConfig(null); setDone(null); await loadAll([{ name: 'customers.csv', text: CUSTOMERS_CSV }, { name: 'orders.csv', text: ORDERS_CSV }]); };
  const stubs: Table[] = summary?.files.map((f) => ({ name: f.name, columns: f.columns, data: [], rows: f.rows })) ?? [];
  const found = config && summary ? conflicts(config, summary.info, stubs) : [];
  const edit = (f: (c: Config) => void) => { setConfig((c) => { if (!c) return c; const n: Config = structuredClone(c); f(n); n.profile = 'custom'; return n; }); setDone(null); };
  const runMask = async () => {
    if (!config) return;
    let s = secret;
    if (!s) { s = randomSecret(); setSecret(s); setShown(true); }
    const d = await step<Done>({ type: 'mask', config, secret: s }, 'done');
    if (d) setDone(d);
  };
  const get = async (i: number) => {
    const f = await step<{ name: string; text: string; json: boolean }>({ type: 'download', index: i }, 'file');
    if (f) download(f.name, f.text, f.json ? 'application/json' : 'text/csv');
  };
  // Masked files join the tab's workspace (memory only), so they can be opened in another tool.
  const keep = async () => {
    if (!summary) return;
    const out: File[] = [];
    for (let i = 0; i < summary.files.length; i++) {
      const f = await step<{ name: string; text: string; json: boolean }>({ type: 'download', index: i }, 'file');
      if (f) out.push(new File([f.text], f.name, { type: f.json ? 'application/json' : 'text/csv' }));
    }
    remember(out, 'data-masking', `masked (${config?.profile} profile)`);
    setCopied('Masked files kept in this tab: open them in another tool from the list above.');
  };
  const copy = async (text: string, what: string) => {
    try { await navigator.clipboard.writeText(text); setCopied(what); } catch { setCopied('Copy failed: your browser blocked clipboard access.'); }
  };
  const report = () => (config && done ? reportMarkdown(config, done.checks, done.notes) : '');

  return (
    <div className="lm dk" data-ready={ready || undefined}>
      <p className="dk-note"><strong>Pseudonymized, not anonymized.</strong> Detection is a starting point, not complete: review every column. Combinations of the columns you keep may still identify people.</p>
      <div className="paste mm-drop" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void choose(e.dataTransfer.files); }}>
        <label htmlFor={`${id}-files`}>Files to mask (CSV, TSV or JSON, up to 50 MB each; several related files at once)</label>
        <input id={`${id}-files`} type="file" multiple accept=".csv,.tsv,.psv,.txt,.json,.ndjson,.jsonl" disabled={busy} onChange={(e) => { void choose(e.target.files); e.target.value = ''; }} />
        {summary?.files.length ? (
          <ul>{summary.files.map((f, i) => (
            <li key={i}>{f.name}: {f.rows.toLocaleString('en-US')} rows{f.malformed ? `, ${f.malformed} malformed row${f.malformed > 1 ? 's' : ''} skipped (fix them in CSV Autopsy first)` : ''} <button type="button" className="btn ghost" aria-label={`Remove ${f.name}`} disabled={busy} onClick={() => remove(i)}>Remove</button></li>
          ))}</ul>
        ) : <p className="muted">Drop files here. Nothing leaves your browser.</p>}
      </div>
      <p className="lm-actions">
        <button type="button" className="btn" disabled={busy} onClick={example}>Try an example</button>
        {busy && <button type="button" className="btn" onClick={reset}>Cancel</button>}
        <span role="status" className="muted">{busy ? 'Working…' : copied}</span>
      </p>
      {error && <p role="alert">✕ {error}</p>}

      {summary && config && summary.files.length > 0 && (
        <>
          <fieldset className="bp-form">
            <legend>Profile and what to preserve</legend>
            <label className="se-field">Profile
              <select value={config.profile === 'custom' ? 'custom' : profile} onChange={(e) => { if (e.target.value === 'custom') return; const p = e.target.value as Profile; setProfile(p); void resuggest(p); }}>
                {PROFILES.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                {config.profile === 'custom' && <option value="custom">Custom (edited)</option>}
              </select>
            </label>
            <p className="muted">{config.profile === 'custom' ? 'Your edits. Pick a profile to start again from its suggestions.' : PROFILES.find((p) => p.id === profile)!.about}</p>
            <div className="dk-preserve">
              {PRESERVE.map((p) => (
                <label key={p.id} className="bp-check">
                  <input type="checkbox" checked={config.preserve.includes(p.id)} onChange={(e) => { const next = e.target.checked ? [...config.preserve, p.id] : config.preserve.filter((x) => x !== p.id); setPreserve(next); edit((c) => { c.preserve = next; }); }} />
                  {p.label}
                </label>
              ))}
            </div>
          </fieldset>

          {summary.files.map((f, fi) => (
            <section key={fi} aria-label={`Rules for ${f.name}`} className="dk-file">
              <h2>{f.name}</h2>
              <div className="se-grid">
                <table className="bp-table dk-rules">
                  <thead><tr><th scope="col">Column</th><th scope="col">Detected</th><th scope="col">Method</th><th scope="col">Mapping domain</th><th scope="col">First value</th></tr></thead>
                  <tbody>
                    {f.columns.map((c, j) => {
                      const info = summary.info.find((x) => x.file === fi && x.column === c)!;
                      const r = config.files[fi].columns[c];
                      const set = (p: object) => edit((n) => { n.files[fi].columns[c] = { ...n.files[fi].columns[c], ...p }; });
                      return (
                        <tr key={c}>
                          <th scope="row">{c}</th>
                          <td>{SENSITIVE(info.category) ? <strong>{info.category}</strong> : info.category} <span className="muted">({info.family})</span></td>
                          <td>
                            <select aria-label={`Method for ${f.name} ${c}`} value={r.method} onChange={(e) => set({ method: e.target.value })}>
                              {METHODS.filter((m) => METHOD_OK(m.id, info.family) || m.id === r.method).map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                            </select>
                            {r.method === 'bucket' && <input aria-label={`Bucket width for ${c}`} className="dk-num" type="number" min="1" placeholder="auto" value={r.width ?? ''} onChange={(e) => set({ width: e.target.value ? Number(e.target.value) : undefined })} />}
                            {r.method === 'perturb' && <input aria-label={`Noise percent for ${c}`} className="dk-num" type="number" min="1" max="50" value={r.pct ?? 5} onChange={(e) => set({ pct: Math.min(50, Math.max(1, Number(e.target.value) || 5)) })} />}
                            {r.method === 'shift' && <input aria-label={`Maximum shift in days for ${c}`} className="dk-num" type="number" min="1" max="3650" value={r.days ?? 30} onChange={(e) => set({ days: Math.min(3650, Math.max(1, Number(e.target.value) || 30)) })} />}
                            <div className="muted dk-ex">{METHODS.find((m) => m.id === r.method)!.example}</div>
                          </td>
                          <td><input aria-label={`Mapping domain for ${f.name} ${c}`} value={r.domain} disabled={['keep', 'drop', 'null', 'redact', 'partial', 'generalize', 'bucket'].includes(r.method)} onChange={(e) => set({ domain: e.target.value })} /></td>
                          <td className="dk-val">{f.preview[0]?.[j] ?? <em className="muted">NULL</em>}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          ))}

          <Relationships config={config} summary={summary} onChange={(rels) => edit((c) => { c.relationships = rels; })} />

          {found.length > 0 && (
            <div role="alert" className="dk-conflicts">
              <p><strong>✕ {found.length} conflict{found.length > 1 ? 's' : ''} with what you chose to preserve.</strong> Change a method or untick the preservation to mask.</p>
              <ul>{found.map((c, i) => <li key={i}><strong>{PRESERVE.find((p) => p.id === c.preserve)?.label}</strong>, {c.where}: {c.why}</li>)}</ul>
            </div>
          )}

          <fieldset className="bp-form">
            <legend>Secret (kept in this tab's memory only)</legend>
            <p className="muted">Every masked value is derived from it (HMAC-SHA-256). The same secret gives the same masked values again, also in the Python script. Leave it empty and a random one is made when you mask.</p>
            <p className="lm-actions">
              <label htmlFor={`${id}-secret`} className="sr-only">Secret</label>
              <input id={`${id}-secret`} type={shown ? 'text' : 'password'} autoComplete="off" spellCheck={false} value={secret} onChange={(e) => { setSecret(e.target.value); setDone(null); }} className="dk-secret" />
              <button type="button" className="btn" onClick={() => setShown((s) => !s)}>{shown ? 'Hide' : 'Show'}</button>
              <button type="button" className="btn" onClick={() => { setSecret(randomSecret()); setShown(true); setDone(null); }}>Generate</button>
              <button type="button" className="btn" disabled={!secret} onClick={() => copy(secret, 'Secret copied. Keep it somewhere safe; it is not saved anywhere.')}>Copy secret</button>
            </p>
          </fieldset>
          <p className="lm-actions">
            <button type="button" className="btn primary" disabled={busy || found.length > 0} onClick={runMask}>Mask the files</button>
          </p>
        </>
      )}

      {done && config && summary && (
        <section aria-label="Masking result">
          <h2>Verification</h2>
          <p className="dk-counts">{STATUS_ORDER.map((s) => `${MARK[s]} ${done.checks.filter((c) => c.status === s).length} ${s}`).join(' · ')}</p>
          <p className="lm-actions">
            {summary.files.map((f, i) => <button key={i} type="button" className="btn primary" onClick={() => get(i)}>Download masked {f.name}</button>)}
            <button type="button" className="btn" onClick={keep}>Keep masked files for other tools</button>
            <button type="button" className="btn" onClick={() => download('masking-report.md', report(), 'text/markdown')}>Report (Markdown)</button>
            <button type="button" className="btn" onClick={() => copy(report(), 'Copied the report (names, counts and statuses; no values).')}>Copy report</button>
            <button type="button" className="btn" onClick={() => download('masking-findings.json', findingsFile(config, done.checks), 'application/json')}>Findings (JSON)</button>
            <button type="button" className="btn" onClick={() => download('masking-config.json', configJson(config), 'application/json')}>Configuration (JSON, no secret)</button>
            <button type="button" className="btn" onClick={() => download('mask.py', pythonScript(config, summary.files.map((f) => f.format)), 'text/x-python')}>Python script</button>
          </p>
          {done.notes.length > 0 && <ul>{done.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
          {summary.files.map((f, i) => (
            <details key={i} open={i === 0}>
              <summary>Before and after: {f.name} (first rows)</summary>
              <div className="se-compare">
                <Grid caption="Before" columns={f.columns} rows={f.preview} />
                <Grid caption="After" columns={done.preview[i].columns} rows={done.preview[i].rows} />
              </div>
            </details>
          ))}
          <details open={done.checks.some((c) => c.status === 'failed') || undefined}>
          <summary>All {done.checks.length} checks (failed and changed first)</summary>
          <div className="se-grid">
            <table className="bp-table">
              <caption className="sr-only">All checks</caption>
              <thead><tr><th scope="col">Status</th><th scope="col">Check</th><th scope="col">Where</th><th scope="col">Detail</th></tr></thead>
              <tbody>
                {[...done.checks].sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status)).map((c, i) => (
                  <tr key={i} className={`dk-${c.status.replace(' ', '-')}`}><td>{MARK[c.status]} {c.status}</td><td>{c.check}</td><td>{c.where}</td><td>{c.detail}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
          </details>
        </section>
      )}

      <details className="et-known">
        <summary>How it works</summary>
        <p className="muted">
          Files are read and masked in a worker in this tab; nothing is uploaded, stored or logged, and the secret and every mapping disappear when you close the tab.
          Each masked value is HMAC-SHA-256 of the secret, the column's mapping domain and the original value (Web Crypto), so the same original in the same domain gets the same masked value in every file.
          Before masking, the tool checks that the methods can keep what you chose to preserve; afterwards it measures it. Reports hold names, counts and statuses, never values.
          Not yet: Parquet files, nested JSON in the Python script, importing a saved configuration.
        </p>
      </details>
    </div>
  );
}

function Relationships({ config, summary, onChange }: { config: Config; summary: Summary; onChange: (r: Config['relationships']) => void }) {
  const [child, setChild] = useState('');
  const [parent, setParent] = useState('');
  const refs = summary.files.flatMap((f, file) => f.columns.map((column) => ({ file, column, label: `${f.name}.${column}` })));
  const label = (r: ColRef) => `${summary.files[r.file]?.name}.${r.column}`;
  const parse = (v: string): ColRef | null => { const r = refs[Number(v)]; return r ? { file: r.file, column: r.column } : null; };
  return (
    <fieldset className="bp-form">
      <legend>Relationships (foreign keys to keep)</legend>
      {config.relationships.length ? (
        <ul>{config.relationships.map((r, i) => (
          <li key={i}>{label(r.child)} → {label(r.parent)} <button type="button" className="btn ghost" aria-label={`Remove relationship ${label(r.child)}`} onClick={() => onChange(config.relationships.filter((_, x) => x !== i))}>Remove</button></li>
        ))}</ul>
      ) : <p className="muted">None found. Add one if a column refers to another file's key.</p>}
      <div className="se-add">
        <label className="se-field">Column<select value={child} onChange={(e) => setChild(e.target.value)}><option value="">(pick)</option>{refs.map((r, i) => <option key={i} value={i}>{r.label}</option>)}</select></label>
        <label className="se-field">refers to<select value={parent} onChange={(e) => setParent(e.target.value)}><option value="">(pick)</option>{refs.map((r, i) => <option key={i} value={i}>{r.label}</option>)}</select></label>
        <button type="button" className="btn" disabled={!parse(child) || !parse(parent) || child === parent} onClick={() => { onChange([...config.relationships, { child: parse(child)!, parent: parse(parent)! }]); setChild(''); setParent(''); }}>Add relationship</button>
      </div>
    </fieldset>
  );
}

function Grid({ columns, rows, caption }: { columns: string[]; rows: Cell[][]; caption: string }) {
  return (
    <div className="se-grid">
      <table className="bp-table">
        <caption>{caption}</caption>
        <thead><tr>{columns.map((c, i) => <th key={i} scope="col">{c}</th>)}</tr></thead>
        <tbody>{rows.map((row, i) => <tr key={i}>{row.map((v, j) => <td key={j}>{v === null ? <em className="muted">NULL</em> : v === '' ? <em className="muted">(empty)</em> : v}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}
