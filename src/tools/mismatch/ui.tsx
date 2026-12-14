import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ToolUIProps } from '../../components/ToolMount';
import { suggestKeys, suggestMapping, summarize, summarizeTotal, type Breakdown, type Cause, type Report, type Sample } from './logic/compare';
import { typeSentence } from './logic/sentences';
import { formatNumber, type ColumnProfile } from './logic/profile';
import { toMarkdown } from './logic/markdown';
import { profileSql, splitList, validateNoExport, type TextType } from './logic/noexport';
import type { Cell, Pair, Table } from './logic/types';
import { examplePair, toCsv } from './fixtures/pairs';

const BASE = import.meta.env.BASE_URL;
const WARN_BYTES = 200 * 1024 * 1024;
type Src = File | { name: string; text: string };
type Engine = typeof import('./engine');

export default function Mismatch({ initialInput }: ToolUIProps) {
  const [mode, setMode] = useState<'files' | 'noexport'>('files');
  const [ready, setReady] = useState(false); // after hydration; tests wait for data-ready
  useEffect(() => setReady(true), []);
  return (
    <div className="mm" data-ready={ready || undefined}>
      <div className="mm-mode" role="group" aria-label="Mode">
        <button type="button" className="btn" aria-pressed={mode === 'files'} onClick={() => setMode('files')}>Compare two files</button>
        <button type="button" className="btn" aria-pressed={mode === 'noexport'} onClick={() => setMode('noexport')}>Can't export data?</button>
      </div>
      {mode === 'files' ? <Files initial={initialInput?.files} /> : <NoExport />}
    </div>
  );
}

function Files({ initial }: { initial?: File[] }) {
  const id = useId();
  const engineMod = useRef<Engine | null>(null);
  const worker = useRef<Worker | null>(null);
  const [engine, setEngine] = useState<{ state: 'loading' | 'ready' | 'error'; pct: number; error?: string }>({ state: 'loading', pct: 0 });
  const [src, setSrc] = useState<{ a?: Src; b?: Src }>(() => (initial?.length === 2 ? { a: initial[0], b: initial[1] } : {}));
  const [tables, setTables] = useState<{ a?: Table; b?: Table }>({});
  const [loadError, setLoadError] = useState('');
  const [mapping, setMapping] = useState<Pair[]>([]);
  const [keys, setKeys] = useState<string[]>([]);
  const [report, setReport] = useState<Report | null>(null);
  const [busy, setBusy] = useState('');
  const [copied, setCopied] = useState('');

  // Load the engine and the compare worker as soon as the tool opens, so nothing is fetched once files arrive.
  useEffect(() => {
    worker.current = new Worker(new URL('./compare.worker.ts', import.meta.url), { type: 'module' });
    import('./engine')
      .then(async (m) => {
        engineMod.current = m;
        await m.startEngine(BASE, (pct) => setEngine({ state: 'loading', pct }));
        await m.keepOffline(BASE).catch(() => {}); // before "ready", so nothing is fetched once files arrive
        setEngine({ state: 'ready', pct: 1 });
      })
      .catch((e) => setEngine({ state: 'error', pct: 0, error: String(e?.message ?? e) }));
    return () => worker.current?.terminate();
  }, []);

  // Read files into tables once both are chosen and the engine is ready.
  useEffect(() => {
    if (engine.state !== 'ready' || !src.a || !src.b) return;
    let stale = false;
    setReport(null);
    setLoadError('');
    const empty = [src.a, src.b].find((s) => s instanceof File && s.size === 0) as File | undefined;
    if (empty) return void setLoadError(`${empty.name} is empty.`);
    setBusy('Reading files…');
    Promise.all([engineMod.current!.loadTable(BASE, src.a), engineMod.current!.loadTable(BASE, src.b)])
      .then(([a, b]) => {
        if (stale) return;
        const m = suggestMapping(a, b);
        setTables({ a, b });
        setMapping(m);
        setKeys(suggestKeys(a, b, m).slice(0, 1));
      })
      .catch((e) => !stale && setLoadError(`Couldn't read these files: ${e?.message ?? e}. Check they are CSV with a header row, Parquet, or JSON (an array of objects, or one object per line).`))
      .finally(() => !stale && setBusy(''));
    return () => {
      stale = true;
    };
  }, [engine.state, src.a, src.b]);

  const size = [src.a, src.b].reduce((n, s) => n + (s instanceof File ? s.size : 0), 0);

  const choose = (slot: 'a' | 'b', files: File[]) => {
    setTables({});
    setReport(null);
    if (files.length >= 2) setSrc({ a: files[0], b: files[1] });
    else if (files[0]) setSrc((s) => ({ ...s, [slot]: files[0] }));
  };

  const run = () => {
    const { a, b } = tables;
    if (!a || !b || !worker.current) return;
    const keyPairs = keys.map((k) => mapping.find((m) => m[0] === k)!).filter(Boolean);
    setBusy('Comparing…');
    worker.current.onmessage = (e) => {
      setBusy('');
      if (e.data.ok) setReport(e.data.report);
      else setLoadError(e.data.error);
    };
    worker.current.postMessage([a, b, keyPairs, mapping]);
  };

  const example = () => {
    const p = examplePair();
    setTables({});
    setReport(null);
    setSrc({ a: { name: p.a.name, text: toCsv(p.a) }, b: { name: p.b.name, text: toCsv(p.b) } });
  };

  const copy = async () => {
    if (!report || !src.a || !src.b) return;
    try {
      await navigator.clipboard.writeText(toMarkdown(report, src.a.name, src.b.name));
      setCopied('Copied summary (counts only, no row values).');
    } catch {
      setCopied('Copy failed: your browser blocked clipboard access.');
    }
  };

  return (
    <>
      <p role="status" className="muted">
        {engine.state === 'loading' && `Loading the file engine (about 35 MB, once)… ${Math.round(engine.pct * 100)}%`}
        {engine.state === 'ready' && 'File engine ready. Files are read in this tab and never uploaded.'}
      </p>
      {engine.state === 'error' && <p role="alert">✕ The file engine failed to load: {engine.error}. Try reloading the page.</p>}

      <div className="mm-files">
        {(['a', 'b'] as const).map((slot) => (
          <div
            key={slot}
            className="paste mm-drop"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              choose(slot, [...e.dataTransfer.files]);
            }}
          >
            <label htmlFor={`${id}-${slot}`}>File {slot.toUpperCase()} (CSV, Parquet or JSON)</label>
            <input id={`${id}-${slot}`} type="file" accept=".csv,.parquet,.json,.ndjson,.jsonl,text/csv,application/json" multiple onChange={(e) => choose(slot, [...(e.target.files ?? [])])} />
            <p className="muted">{src[slot] ? `${src[slot]!.name}${tables[slot] ? `: ${tables[slot]!.rows.toLocaleString()} rows, ${tables[slot]!.columns.length} columns` : ''}` : 'Drop a file here, or both files at once.'}</p>
          </div>
        ))}
      </div>
      {size > WARN_BYTES && <p><strong>⚠ Warning:</strong> {Math.round(size / 1048576)} MB in total. Large files can take a while or run out of memory in a browser tab.</p>}

      <div className="lm-actions">
        <button type="button" className="btn" onClick={example}>Try an example</button>
        <button type="button" className="btn primary" disabled={!report} onClick={copy}>Copy summary</button>
        <span role="status" className="muted">{copied || busy}</span>
      </div>
      {loadError && <p role="alert">✕ {loadError}</p>}

      {tables.a && tables.b && (
        <section aria-label="Columns and keys" className="mm-setup">
          <h2>Confirm columns and keys</h2>
          <p className="muted">Columns are paired by name, ignoring case. Tick the key column(s) that identify a row; unique columns are suggested.</p>
          <table className="bp-table">
            <thead><tr><th scope="col">Key</th><th scope="col">File A column</th><th scope="col">File B column</th></tr></thead>
            <tbody>
              {tables.a.columns.map((ca) => {
                const pair = mapping.find((m) => m[0] === ca);
                return (
                  <tr key={ca}>
                    <td>
                      <input type="checkbox" aria-label={`Use ${ca} as a key`} disabled={!pair} checked={keys.includes(ca)}
                        onChange={(e) => setKeys((k) => (e.target.checked ? [...k, ca] : k.filter((x) => x !== ca)))} />
                    </td>
                    <td>{ca}</td>
                    <td>
                      <select aria-label={`File B column for ${ca}`} value={pair?.[1] ?? ''}
                        onChange={(e) => {
                          const v = e.target.value;
                          setMapping((m) => [...m.filter((x) => x[0] !== ca && x[1] !== v), ...(v ? [[ca, v] as Pair] : [])]);
                          if (!v) setKeys((k) => k.filter((x) => x !== ca));
                        }}>
                        <option value="">(not compared)</option>
                        {tables.b!.columns.map((cb) => <option key={cb} value={cb}>{cb}</option>)}
                      </select>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p>
            <button type="button" className="btn primary" disabled={!keys.length || !!busy} onClick={run}>Compare</button>{' '}
            {!keys.length && <span className="muted">Pick at least one key column.</span>}
          </p>
        </section>
      )}

      {report && src.a && src.b && <ReportView r={report} />}
    </>
  );
}

const show = (v: Cell) => (v === null ? <em>NULL</em> : <span className="mm-val">‘{v}’</span>);
const keyText = (k: string[]) => k.join(' · ');

function Samples({ rows }: { rows: Sample[] }) {
  return (
    <table className="bp-table mm-samples">
      <thead><tr><th scope="col">Key</th><th scope="col">A</th><th scope="col">B</th></tr></thead>
      <tbody>{rows.map((s, i) => <tr key={i}><td>{keyText(s.key)}</td><td>{show(s.a)}</td><td>{show(s.b)}</td></tr>)}</tbody>
    </table>
  );
}

function CauseView({ c }: { c: Cause }) {
  return (
    <li className="mm-cause">
      <strong>{c.label}</strong>: {c.count.toLocaleString()} row{c.count > 1 ? 's' : ''}{' '}
      <span className="tag">{c.confidence === 'likely' ? '✓ Likely' : '? Possible'}</span>
      <p>{c.detail} <em>Fix:</em> {c.fix}</p>
      <details><summary>Samples</summary><Samples rows={c.samples} /></details>
    </li>
  );
}

function ReportView({ r, label }: { r: Report; label?: string }) {
  const facts = useMemo(() => {
    const f: string[] = [`${r.rows.a.toLocaleString()} rows in A, ${r.rows.b.toLocaleString()} in B. ${r.matched.toLocaleString()} keys appear exactly once on both sides and were compared.`];
    if (r.schema.onlyA.length || r.schema.onlyB.length) f.push(`Columns only in A: ${r.schema.onlyA.join(', ') || 'none'}. Only in B: ${r.schema.onlyB.join(', ') || 'none'}.`);
    if (r.duplicates.a.keys || r.duplicates.b.keys) f.push(`Duplicate keys: ${r.duplicates.a.keys} in A (${r.duplicates.a.rows} rows), ${r.duplicates.b.keys} in B (${r.duplicates.b.rows} rows). Left out of value comparison so one duplicate doesn't inflate every count.`);
    f.push(`Keys only in A: ${r.orphans.onlyA.toLocaleString()}. Only in B: ${r.orphans.onlyB.toLocaleString()}.`);
    return f;
  }, [r]);
  return (
    <section aria-label={label ?? 'Report'} className={label ? 'mm-report mm-nested' : 'mm-report'}>
      <h2>{label ?? 'What we found'}</h2>
      <ul>{facts.map((f) => <li key={f}>{f}</li>)}</ul>
      {r.duplicates.a.samples.length + r.duplicates.b.samples.length > 0 && (
        <details><summary>Duplicate key samples</summary><p>A: {r.duplicates.a.samples.map(keyText).join('; ') || 'none'}</p><p>B: {r.duplicates.b.samples.map(keyText).join('; ') || 'none'}</p></details>
      )}
      {r.orphans.keyFixes.map((f) => (
        <div key={f.reason} className="mm-finding">
          <strong>{f.count} key{f.count > 1 ? 's only match' : ' only matches'} after {f.reason === 'combined' ? 'trimming, uppercasing and stripping leading zeros' : f.reason === 'spaces' ? 'trimming spaces' : f.reason === 'case' ? 'ignoring case' : 'stripping leading zeros'}.</strong>
          <p className="muted">These are the same rows keyed differently. Samples: {f.samples.map(([a, b]) => `‘${keyText(a)}’ vs ‘${keyText(b)}’`).join('; ')}</p>
        </div>
      ))}
      {(r.orphans.samplesA.length > 0 || r.orphans.samplesB.length > 0) && (
        <details><summary>Keys on one side only (samples)</summary><p>Only in A: {r.orphans.samplesA.map(keyText).join('; ') || 'none'}</p><p>Only in B: {r.orphans.samplesB.map(keyText).join('; ') || 'none'}</p></details>
      )}
      {r.types.length > 0 && (
        <>
          <h3>Type mismatches</h3>
          {r.types.map((t) => (
            <div key={t.a} className="mm-finding">
              <strong>{typeSentence(t)}</strong> <span className="tag">✓ Certain</span>
              {t.samples.length > 0 && <p className="muted">Values that don't fit: {t.samples.map((v) => `‘${v}’`).join(', ')}</p>}
            </div>
          ))}
        </>
      )}
      {r.totals.length > 0 && (
        <>
          <h3>Where the totals differ</h3>
          {r.totals.map((t) => <TotalView key={t.a} t={t} />)}
        </>
      )}
      {!r.columns.length && <p>All compared values are identical for matched keys.</p>}
      {r.columns.map((c) => (
        <article key={c.a} className="mm-col">
          <h3>{summarize(c)}</h3>
          <ul className="mm-causes">{c.causes.map((x) => <CauseView key={x.id} c={x} />)}</ul>
          <div className="mm-unexplained">
            <strong>Unexplained: {c.unexplained.count.toLocaleString()}</strong>
            {c.unexplained.count > 0 ? <Samples rows={c.unexplained.samples} /> : <span className="muted"> (every difference has a likely cause)</span>}
          </div>
        </article>
      ))}
      {r.nested.map((n) => (
        <ReportView
          key={n.a}
          r={n.report}
          label={`Items in ${n.a}: one row per item, matched on ${n.itemKey === '#' ? 'their position in the list (no field identifies them)' : n.itemKey}`}
        />
      ))}
      <ProfilesView profiles={r.profiles} />
    </section>
  );
}

function TotalView({ t }: { t: Breakdown }) {
  return (
    <div className="mm-finding">
      <p><strong>{summarizeTotal(t)}</strong></p>
      <table className="bp-table">
        <caption className="muted">Contribution to A − B. The rows add up to the difference.</caption>
        <thead><tr><th scope="col">Source</th><th scope="col" className="num">A − B</th></tr></thead>
        <tbody>
          {t.parts.map((p) => <tr key={p.label}><td>{p.label}</td><td className="num">{formatNumber(p.amount, t.scale)}</td></tr>)}
        </tbody>
      </table>
    </div>
  );
}

function ProfilesView({ profiles }: { profiles: ColumnProfile[] }) {
  const shifted = profiles.filter((p) => p.shifts.length);
  const pct = (n: number, of: number) => `${of ? ((n / of) * 100).toFixed(1) : '0.0'}%`;
  const num = (x: number | undefined, s: number) => (x === undefined ? '' : formatNumber(x, s));
  return (
    <>
      <h3>Column profiles</h3>
      {shifted.length > 0 ? (
        <ul>
          {shifted.flatMap((p) => p.shifts.map((s) => (
            <li key={p.a + s}><span className="tag">? Check this</span> <strong>{p.a === p.b ? p.a : `${p.a} / ${p.b}`}</strong>: {s}</li>
          )))}
        </ul>
      ) : (
        <p className="muted">No large shifts in NULL rates, averages or distinct counts.</p>
      )}
      <details>
        <summary>All columns</summary>
        <div className="mm-scroll">
          <table className="bp-table">
            <thead><tr><th scope="col">Column</th><th scope="col">Type</th><th scope="col">NULL A</th><th scope="col">NULL B</th><th scope="col">Distinct A</th><th scope="col">Distinct B</th><th scope="col">Avg A</th><th scope="col">Avg B</th></tr></thead>
            <tbody>
              {profiles.map((p) => (
                <tr key={p.a}>
                  <td>{p.a}</td><td>{p.kind}</td>
                  <td className="num">{pct(p.A.nulls, p.A.rows)}</td><td className="num">{pct(p.B.nulls, p.B.rows)}</td>
                  <td className="num">{p.A.distinct.toLocaleString()}</td><td className="num">{p.B.distinct.toLocaleString()}</td>
                  <td className="num">{num(p.A.mean, p.scale + 2)}</td><td className="num">{num(p.B.mean, p.scale + 2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </>
  );
}

function NoExport() {
  const id = useId();
  const [table, setTable] = useState('analytics.orders');
  const [keys, setKeys] = useState('order_id');
  const [cols, setCols] = useState('status, updated_at');
  const [nums, setNums] = useState('amount');
  const [textType, setTextType] = useState<TextType>('VARCHAR(100)');
  const [copied, setCopied] = useState('');
  const input = { table, keys: splitList(keys), columns: splitList(cols), numeric: splitList(nums), textType };
  const errors = validateNoExport(input);
  const sql = errors.length ? '' : profileSql(input);
  return (
    <div className="bp-form mm-noexport">
      <p className="muted">For data you can't export: run this query on each system and compare the two results row by row. Use each system's own table name.</p>
      <fieldset>
        <legend>Table</legend>
        <label htmlFor={`${id}-t`}>Table</label>
        <input id={`${id}-t`} value={table} spellCheck={false} onChange={(e) => setTable(e.target.value)} />
        <label htmlFor={`${id}-k`}>Key columns</label>
        <input id={`${id}-k`} value={keys} spellCheck={false} onChange={(e) => setKeys(e.target.value)} />
        <label htmlFor={`${id}-c`}>Columns to profile</label>
        <input id={`${id}-c`} value={cols} spellCheck={false} onChange={(e) => setCols(e.target.value)} />
        <label htmlFor={`${id}-n`}>Numeric columns (also summed)</label>
        <input id={`${id}-n`} value={nums} spellCheck={false} onChange={(e) => setNums(e.target.value)} />
        <label htmlFor={`${id}-x`}>Text type</label>
        <select id={`${id}-x`} value={textType} onChange={(e) => setTextType(e.target.value as TextType)}>
          <option value="VARCHAR(100)">VARCHAR(100): Snowflake, Postgres, SQL Server, Teradata, Redshift</option>
          <option value="STRING">STRING: BigQuery, Databricks</option>
        </select>
      </fieldset>
      <div>
        {errors.length > 0 && <div role="alert" className="bp-errors">{errors.map((e) => <p key={e}>✕ {e}</p>)}</div>}
        {sql && (
          <>
            <pre className="bp-pre" tabIndex={0}><code>{sql}</code></pre>
            <div className="lm-actions">
              <button type="button" className="btn primary" onClick={() => navigator.clipboard.writeText(sql).then(() => setCopied('Copied SQL.'), () => setCopied('Copy failed.'))}>Copy SQL</button>
              <span role="status" className="muted">{copied}</span>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
