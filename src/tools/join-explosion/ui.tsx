import { useEffect, useId, useRef, useState } from 'react';
import type { ToolUIProps } from '../../components/ToolMount';
import type { Pair, Table } from '../mismatch/logic/types';
import { toCsv } from '../mismatch/fixtures/pairs';
import { analyzeJoin, RELATIONSHIP, type JoinReport, type JoinType } from './logic/analyze';
import { sentences, toMarkdown } from './logic/sentences';
import { formatNumber as money } from '../mismatch/logic/profile';
import { joinSql, validateSql } from './logic/sql';
import { examplePair } from './fixtures/joins';
import { isNum } from '../mismatch/logic/parse';

const BASE = import.meta.env.BASE_URL;
type Src = File | { name: string; text: string };
type Engine = typeof import('../mismatch/engine');

export default function JoinExplosion({ initialInput }: ToolUIProps) {
  const [mode, setMode] = useState<'files' | 'sql'>('files');
  const [ready, setReady] = useState(false); // after hydration; tests wait for data-ready
  useEffect(() => setReady(true), []);
  return (
    <div className="mm je" data-ready={ready || undefined}>
      <div className="mm-mode" role="group" aria-label="Mode">
        <button type="button" className="btn" aria-pressed={mode === 'files'} onClick={() => setMode('files')}>Check two files</button>
        <button type="button" className="btn" aria-pressed={mode === 'sql'} onClick={() => setMode('sql')}>Can't export data?</button>
      </div>
      {mode === 'files' ? <Files initial={initialInput?.files} /> : <NoFiles />}
    </div>
  );
}

/** Same-named columns first, then the rest, as key suggestions. */
const suggestKey = (l: Table, r: Table): Pair[] => {
  const same = l.columns.filter((c) => r.columns.includes(c));
  const hint = (c: string) => (/(^|_)(id|key)$/i.test(c) ? 0 : 1);
  const c = same.sort((x, y) => hint(x) - hint(y))[0];
  return c ? [[c, c]] : [[l.columns[0], r.columns[0]]];
};
const numericCols = (t: Table) => t.columns.filter((c, i) => t.data[i].some((v) => v !== null) && t.data[i].every((v) => v === null || v.trim() === '' || isNum(v)));

function Files({ initial }: { initial?: File[] }) {
  const id = useId();
  const engineMod = useRef<Engine | null>(null);
  const [engine, setEngine] = useState<{ state: 'loading' | 'ready' | 'error'; pct: number; error?: string }>({ state: 'loading', pct: 0 });
  const [src, setSrc] = useState<{ l?: Src; r?: Src }>(() => (initial?.length === 2 ? { l: initial[0], r: initial[1] } : {}));
  const [tables, setTables] = useState<{ l?: Table; r?: Table }>({});
  const [keys, setKeys] = useState<Pair[]>([]);
  const [join, setJoin] = useState<JoinType>('left');
  const [measure, setMeasure] = useState('');
  const [report, setReport] = useState<JoinReport | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [copied, setCopied] = useState('');

  // Load the engine when the tool opens, so nothing is fetched once files arrive.
  useEffect(() => {
    import('../mismatch/engine')
      .then(async (m) => {
        engineMod.current = m;
        await m.startEngine(BASE, (pct) => setEngine({ state: 'loading', pct }));
        await m.keepOffline(BASE).catch(() => {});
        setEngine({ state: 'ready', pct: 1 });
      })
      .catch((e) => setEngine({ state: 'error', pct: 0, error: String(e?.message ?? e) }));
  }, []);

  useEffect(() => {
    if (engine.state !== 'ready' || !src.l || !src.r) return;
    let stale = false;
    setReport(null);
    setError('');
    const empty = [src.l, src.r].find((s) => s instanceof File && s.size === 0) as File | undefined;
    if (empty) return void setError(`${empty.name} is empty.`);
    setBusy('Reading files…');
    Promise.all([engineMod.current!.loadTable(BASE, src.l), engineMod.current!.loadTable(BASE, src.r)])
      .then(([l, r]) => {
        if (stale) return;
        setTables({ l, r });
        setKeys(suggestKey(l, r));
        const nums = numericCols(l).filter((c) => /amount|revenue|price|total|sales|value|qty|quantity|cost/i.test(c));
        setMeasure(nums[0] ?? '');
      })
      .catch((e) => !stale && setError(`Couldn't read these files: ${e?.message ?? e}. Check they are CSV with a header row, Parquet, or JSON.`))
      .finally(() => !stale && setBusy(''));
    return () => {
      stale = true;
    };
  }, [engine.state, src.l, src.r]);

  const choose = (slot: 'l' | 'r', files: File[]) => {
    setTables({});
    setReport(null);
    if (files.length >= 2) setSrc({ l: files[0], r: files[1] });
    else if (files[0]) setSrc((s) => ({ ...s, [slot]: files[0] }));
  };

  const run = () => {
    const { l, r } = tables;
    if (!l || !r) return;
    setBusy('Checking the join…');
    setTimeout(() => {
      try {
        setReport(analyzeJoin(l, r, keys, join, measure || undefined));
        setError('');
      } catch (e) {
        setError(e instanceof RangeError ? 'Ran out of memory. Try smaller extracts, or the SQL mode.' : String((e as Error).message ?? e));
      }
      setBusy('');
    }, 0);
  };

  const example = () => {
    const p = examplePair();
    setSrc({ l: { name: p.left.name, text: toCsv(p.left) }, r: { name: p.right.name, text: toCsv(p.right) } });
    setTables({});
    setReport(null);
    setJoin('inner');
  };

  const copy = async () => {
    if (!report || !src.l || !src.r) return;
    try {
      await navigator.clipboard.writeText(toMarkdown(report, src.l.name, src.r.name));
      setCopied('Copied summary (counts and names only, no row values).');
    } catch {
      setCopied('Copy failed: your browser blocked clipboard access.');
    }
  };

  const slots = [
    ['l', 'Left table: the one you start from (e.g. orders)'],
    ['r', 'Right table: the one you join to it (e.g. customers)'],
  ] as const;

  return (
    <>
      <p role="status" className="muted">
        {engine.state === 'loading' && `Loading the file engine (about 35 MB, once)… ${Math.round(engine.pct * 100)}%`}
        {engine.state === 'ready' && 'File engine ready. Files are read in this tab and never uploaded.'}
      </p>
      {engine.state === 'error' && <p role="alert">✕ The file engine failed to load: {engine.error}. Try reloading the page.</p>}

      <div className="mm-files">
        {slots.map(([slot, label]) => (
          <div key={slot} className="paste mm-drop" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); choose(slot, [...e.dataTransfer.files]); }}>
            <label htmlFor={`${id}-${slot}`}>{label}</label>
            <input id={`${id}-${slot}`} type="file" accept=".csv,.parquet,.json,.ndjson,.jsonl,text/csv,application/json" multiple onChange={(e) => choose(slot, [...(e.target.files ?? [])])} />
            <p className="muted">{src[slot] ? `${src[slot]!.name}${tables[slot] ? `: ${tables[slot]!.rows.toLocaleString()} rows, ${tables[slot]!.columns.length} columns` : ''}` : 'CSV, Parquet or JSON. Drop a file here, or both at once.'}</p>
          </div>
        ))}
      </div>

      <div className="lm-actions">
        <button type="button" className="btn" onClick={example}>Try an example</button>
        <button type="button" className="btn primary" disabled={!report} onClick={copy}>Copy summary</button>
        <span role="status" className="muted">{copied || busy}</span>
      </div>
      {error && <p role="alert">✕ {error}</p>}

      {tables.l && tables.r && (
        <section aria-label="Join setup" className="mm-setup">
          <h2>Describe the join</h2>
          <fieldset className="je-keys">
            <legend>Join keys (ON left = right)</legend>
            {keys.map(([lk, rk], i) => (
              <div key={i} className="je-key">
                <select aria-label={`Left key ${i + 1}`} value={lk} onChange={(e) => setKeys((k) => k.map((p, j) => (j === i ? [e.target.value, p[1]] : p)))}>
                  {tables.l!.columns.map((c) => <option key={c}>{c}</option>)}
                </select>
                <span aria-hidden="true">=</span>
                <select aria-label={`Right key ${i + 1}`} value={rk} onChange={(e) => setKeys((k) => k.map((p, j) => (j === i ? [p[0], e.target.value] : p)))}>
                  {tables.r!.columns.map((c) => <option key={c}>{c}</option>)}
                </select>
                {keys.length > 1 && <button type="button" className="btn" aria-label={`Remove key ${i + 1}`} onClick={() => setKeys((k) => k.filter((_, j) => j !== i))}>Remove</button>}
              </div>
            ))}
            <button type="button" className="btn" onClick={() => setKeys((k) => [...k, [tables.l!.columns[0], tables.r!.columns[0]]])}>Add a key column</button>
          </fieldset>
          <div className="je-options">
            <label>
              Join type
              <select value={join} onChange={(e) => setJoin(e.target.value as JoinType)}>
                <option value="left">LEFT JOIN</option>
                <option value="inner">INNER JOIN</option>
              </select>
            </label>
            <label>
              Measure to check (left table, optional)
              <select value={measure} onChange={(e) => setMeasure(e.target.value)}>
                <option value="">(none)</option>
                {numericCols(tables.l).map((c) => <option key={c}>{c}</option>)}
              </select>
            </label>
          </div>
          <p><button type="button" className="btn primary" disabled={!!busy} onClick={run}>Check the join</button></p>
        </section>
      )}

      {report && src.l && src.r && <ReportView r={report} left={src.l.name} right={src.r.name} />}
    </>
  );
}

function ReportView({ r, left, right }: { r: JoinReport; left: string; right: string }) {
  const [head, rel, ...rest] = sentences(r, left, right);
  const safe = RELATIONSHIP[r.relationship].safe;
  return (
    <section aria-label="Report" className="mm-report">
      <h2>What the join does</h2>
      <p className="je-head"><strong>{head}</strong></p>
      <p>
        <span className="tag">{safe ? '✓ Safe' : '⚠ Adds rows'}</span> {rel} <span className="tag">✓ Certain</span>
      </p>
      <ul>{rest.map((s) => <li key={s}>{s.startsWith('Check this:') ? <><span className="tag">? Check this</span> {s.slice(12)}</> : s}</li>)}</ul>
      {r.measure && (
        <table className="bp-table">
          <caption className="muted">SUM({r.measure.column}), exactly</caption>
          <tbody>
            <tr><th scope="row">Before the join</th><td className="num">{money(r.measure.before, r.measure.scale)}</td></tr>
            <tr><th scope="row">Added by duplicate keys</th><td className="num">{money(r.measure.fromDuplicates, r.measure.scale)}</td></tr>
            <tr><th scope="row">Lost with unmatched rows</th><td className="num">{money(r.measure.fromUnmatched, r.measure.scale)}</td></tr>
            <tr><th scope="row">After the join</th><td className="num"><strong>{money(r.measure.after, r.measure.scale)}</strong></td></tr>
          </tbody>
        </table>
      )}
      {r.fanOut.top.length > 0 && (
        <>
          <h3>Keys that add the most rows</h3>
          <div className="mm-scroll">
            <table className="bp-table">
              <thead><tr><th scope="col">Key</th><th scope="col" className="num">Left rows</th><th scope="col" className="num">Right rows</th><th scope="col" className="num">Rows added</th></tr></thead>
              <tbody>{r.fanOut.top.map((f) => <tr key={f.key.join('·')}><td>{f.key.join(' · ')}</td><td className="num">{f.leftRows.toLocaleString()}</td><td className="num">{f.rightRows.toLocaleString()}</td><td className="num">{f.extra.toLocaleString()}</td></tr>)}</tbody>
            </table>
          </div>
        </>
      )}
      {!safe && (
        <>
          <h3>Ways to fix it</h3>
          <ul>
            <li>Keep one row per key on the right before joining, e.g. <code>QUALIFY ROW_NUMBER() OVER (PARTITION BY key ORDER BY valid_from DESC) = 1</code>, or a current-row filter.</li>
            <li>Add the column that tells the repeated rows apart to the join condition.</li>
            <li>Aggregate the right table to the key's grain first, then join.</li>
          </ul>
        </>
      )}
    </section>
  );
}

function NoFiles() {
  const id = useId();
  const [left, setLeft] = useState('sales.orders');
  const [right, setRight] = useState('dim.customers');
  const [lk, setLk] = useState('customer_id');
  const [rk, setRk] = useState('customer_id');
  const [measure, setMeasure] = useState('revenue');
  const [copied, setCopied] = useState('');
  const split = (s: string) => s.split(/[\s,]+/).filter(Boolean);
  const [ls, rs] = [split(lk), split(rk)];
  const pairErr = ls.length !== rs.length ? ['Give the same number of left and right key columns.'] : [];
  const input = { left, right, keys: ls.map((c, i) => [c, rs[i] ?? ''] as Pair), measure: measure.trim() };
  const errors = [...pairErr, ...validateSql(input)];
  const sql = errors.length ? '' : joinSql(input);
  return (
    <div className="bp-form mm-noexport">
      <p className="muted">For data you can't export: run these queries in your warehouse. They give the same numbers this tool computes from files.</p>
      <fieldset>
        <legend>Join</legend>
        <label htmlFor={`${id}-l`}>Left table</label>
        <input id={`${id}-l`} value={left} spellCheck={false} onChange={(e) => setLeft(e.target.value)} />
        <label htmlFor={`${id}-r`}>Right table</label>
        <input id={`${id}-r`} value={right} spellCheck={false} onChange={(e) => setRight(e.target.value)} />
        <label htmlFor={`${id}-lk`}>Left key columns</label>
        <input id={`${id}-lk`} value={lk} spellCheck={false} onChange={(e) => setLk(e.target.value)} />
        <label htmlFor={`${id}-rk`}>Right key columns (same order)</label>
        <input id={`${id}-rk`} value={rk} spellCheck={false} onChange={(e) => setRk(e.target.value)} />
        <label htmlFor={`${id}-m`}>Measure to check (optional)</label>
        <input id={`${id}-m`} value={measure} spellCheck={false} onChange={(e) => setMeasure(e.target.value)} />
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
