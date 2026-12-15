import { useEffect, useId, useRef, useState } from 'react';
import type { ToolUIProps } from '../../components/ToolMount';
import { broken as isBroken, describe, KIND_LABEL, problem, type Agg, type Assertion, type AssertionKind } from './logic/assert';
import { parseCell, type Dataset } from './logic/data';
import { toSqlScript } from './logic/export';
import type { Case, Investigation, Result, Verdict } from './logic/investigate';
import { toJson, toMarkdown } from './logic/report';
import { RULES, type Severity } from './logic/rules';
import { EXAMPLE_ASSERTIONS, EXAMPLE_DDL, EXAMPLE_SQL } from './fixtures/example';

const BASE = import.meta.env.BASE_URL;
const SEVERITIES: Severity[] = ['high', 'medium', 'low', 'info'];
type Engine = { state: 'loading'; pct: number } | { state: 'ready' } | { state: 'error'; error: string };
type Done = Exclude<Investigation, { error: string }>;
type Mods = { engine: typeof import('./engine'); investigate: typeof import('./logic/investigate') };
type Inputs = { sql: string; ddl: string; seed: number; reference: string; ordered: boolean; assertions: Assertion[]; data: Dataset | null; files: Dataset | null };
type FileNote = { file: string; table: string; rows: number; total: number; text: string[] };
const MAX_BYTES = 50 * 1024 * 1024;
type Ctx = { mods: Mods; r: Done };

function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function SqlEdgeCases({ initialInput }: ToolUIProps) {
  const id = useId();
  const [inp, setInp] = useState<Inputs>({ sql: initialInput?.text ?? '', ddl: '', seed: 1, reference: '', ordered: false, assertions: [], data: null, files: null });
  const [fileNotes, setFileNotes] = useState<FileNote[]>([]);
  const [fileError, setFileError] = useState('');
  const set = (p: Partial<Inputs>) => setInp((x) => ({ ...x, ...p }));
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

  // Your files as tables (CSV or JSON): they replace the made-up table of the same name.
  const takeFiles = async (list: ArrayLike<File>) => {
    setFileError('');
    const [{ loadText }, { fileTable, textColumnNotes }] = await Promise.all([import('../data-quality/logic/load'), import('./logic/files')]);
    const files: Dataset = new Map(inp.files ?? []);
    const notes = fileNotes.filter((n) => ![...Array.from(list)].some((f) => f.name === n.file));
    for (const f of Array.from(list)) {
      if (f.size > MAX_BYTES) { setFileError(`${f.name} is over 50 MB.`); continue; }
      try {
        const l = loadText(await f.text(), f.name);
        const t = fileTable(l.table, f.name);
        files.set(t.key, t);
        notes.push({ file: f.name, table: t.name, rows: t.rows.length, total: l.totalRows, text: textColumnNotes(l.table, t) });
      } catch {
        setFileError(`${f.name}: couldn't read it as CSV or JSON.`);
      }
    }
    setFileNotes(notes);
    setInp((x) => ({ ...x, files: files.size ? files : null, data: null, sql: x.sql.trim() || (notes[0] ? `SELECT *\nFROM ${notes[0].table}` : '') }));
  };
  useEffect(() => { if (initialInput?.files?.length) void takeFiles(initialInput.files); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const go = async (over: Partial<Inputs> = {}) => {
    if (!mods.current) return;
    const x = { ...inp, ...over };
    if (Object.keys(over).length) setInp(x);
    const mine = ++run.current;
    setBusy(true);
    setResult(null);
    setCopied('');
    const today = new Date().toISOString().slice(0, 10);
    const r = await mods.current.investigate
      .investigate(x.sql, x.ddl, x.seed, today, mods.current.engine.browserDb(BASE), { assertions: x.assertions, reference: x.reference, ordered: x.ordered, data: x.data ?? undefined, files: x.files ?? undefined })
      .catch((e) => ({ error: String((e as Error).message ?? e) }));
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
  const can = engine.state === 'ready' && !busy;
  const done = result && !('error' in result) ? result : null;

  return (
    <div className="lm se" data-ready={ready || undefined}>
      <label htmlFor={`${id}-sql`} className="lm-label">SELECT query (DuckDB syntax; WITH / CTEs welcome)</label>
      <textarea id={`${id}-sql`} rows={12} spellCheck={false} value={inp.sql} onChange={(e) => set({ sql: e.target.value, data: null })} placeholder="SELECT … FROM orders …" />
      <div className="lm-actions">
        <label className="btn">Use my files as tables<input type="file" className="sr-only" multiple accept=".csv,.tsv,.psv,.txt,.json,.ndjson,.jsonl" onChange={(e) => { if (e.target.files) void takeFiles(e.target.files); e.target.value = ''; }} /></label>
        {fileNotes.length > 0 && <button type="button" className="btn ghost" onClick={() => { setFileNotes([]); set({ files: null, data: null }); }}>Use made-up data only</button>}
      </div>
      {fileError && <p role="alert">✕ {fileError}</p>}
      {fileNotes.length > 0 && (
        <p className="muted">Tables from your files (they replace the made-up tables of the same name; edge cases are applied on top): {fileNotes.map((n) => `${n.table} from ${n.file} (${n.rows < n.total ? `first ${n.rows.toLocaleString('en-US')} of ${n.total.toLocaleString('en-US')}` : n.rows.toLocaleString('en-US')} rows)`).join('; ')}.</p>
      )}
      {fileNotes.some((n) => n.text.length > 0) && (
        <ul className="muted" aria-label="Columns read as text">{fileNotes.flatMap((n) => n.text.map((t) => <li key={n.table + t}>{n.table}.{t}</li>))}</ul>
      )}
      <details className="lm-ddl" open={!!inp.ddl}>
        <summary>Table definitions (optional: CREATE TABLE statements set the column types)</summary>
        <textarea aria-label="Table definitions" rows={6} spellCheck={false} value={inp.ddl} onChange={(e) => set({ ddl: e.target.value, data: null })} />
      </details>
      <details className="lm-ddl" open={!!inp.reference}>
        <summary>Reference query (optional: a SELECT you trust; both run on the same data)</summary>
        <textarea aria-label="Reference query" rows={6} spellCheck={false} value={inp.reference} onChange={(e) => set({ reference: e.target.value })} />
        <label className="bp-check"><input type="checkbox" checked={inp.ordered} onChange={(e) => set({ ordered: e.target.checked })} /> Row order must match too</label>
      </details>
      <AssertionsEditor list={inp.assertions} onChange={(assertions) => set({ assertions })} r={done} />
      <p className="lm-actions">
        <label htmlFor={`${id}-seed`}>Seed</label>
        <input id={`${id}-seed`} type="number" min="1" max="999999" value={inp.seed} onChange={(e) => set({ seed: Math.max(1, Math.floor(Number(e.target.value)) || 1), data: null })} className="se-seed" />
        <button type="button" className="btn primary" disabled={!can || !inp.sql.trim()} onClick={() => go()}>Try to break it</button>
        <button type="button" className="btn" disabled={!can} onClick={() => { setFileNotes([]); void go({ sql: EXAMPLE_SQL, ddl: EXAMPLE_DDL, reference: '', ordered: false, assertions: EXAMPLE_ASSERTIONS, data: null, files: null }); }}>Try an example</button>
        <button type="button" className="btn" disabled={!done} onClick={() => done && copy(toMarkdown(done), 'Copied the report (rules, names, assertions, row counts; not your query text).')}>Copy report as Markdown</button>
        <button type="button" className="btn" disabled={!done} onClick={() => done && download('sql-edge-cases.findings.json', toJson(done), 'application/json')}>Findings (JSON)</button>
        <span role="status" className="muted">{copied}</span>
      </p>
      <p role="status" className="muted">
        {engine.state === 'loading' && `Loading the SQL engine… ${Math.round(engine.pct * 100)}%`}
        {engine.state === 'ready' && !busy && 'SQL engine ready. Your query runs here, on made-up data, with files and network switched off.'}
        {busy && <>Running… <button type="button" className="btn" onClick={stop}>Cancel</button></>}
      </p>
      {engine.state === 'error' && <p role="alert">✕ {engine.error}</p>}
      {result && 'error' in result && <p role="alert">✕ {result.error}</p>}
      {done && mods.current && (
        <ReportView ctx={{ mods: mods.current, r: done }} edited={!!inp.data} onData={(data) => go({ data })} />
      )}

      <details className="et-known">
        <summary>The {RULES.length} risk categories</summary>
        <ul>{RULES.map((r) => <li key={r.id}>{r.id} {r.title}</li>)}</ul>
        <p className="muted">
          Only one SELECT (with CTEs) is accepted: DuckDB's own parser refuses anything else, and the query runs in a separate engine with external access off and its settings locked.
          Each assertion and the reference query are checked the same way. Table and column types come from your CREATE TABLE statements, or are guessed from names and how the query uses them.
          A result that changes on an edge case is something to check; the query is called incorrect only when it breaks one of your assertions or differs from your reference query.
          Not yet: three-part names (db.schema.table), table functions such as read_csv, and dialects other than DuckDB.
        </p>
      </details>
    </div>
  );
}

const EMPTY: Record<string, string> = {};

function AssertionsEditor({ list, onChange, r }: { list: Assertion[]; onChange: (a: Assertion[]) => void; r: Done | null }) {
  const id = useId();
  const [kind, setKind] = useState<AssertionKind>('row_count');
  const [f, setF] = useState<Record<string, string>>(EMPTY);
  const [msg, setMsg] = useState('');
  const columns = r && !('error' in r.base) ? r.base.columns : [];
  const tables = r ? [...r.data.values()] : [];
  const field = (k: string, label: string, props: Record<string, unknown> = {}) => (
    <label className="se-field">{label}<input value={f[k] ?? ''} onChange={(e) => setF({ ...f, [k]: e.target.value })} {...props} /></label>
  );
  const colPick = (k: string, label: string) => (
    <label className="se-field">{label}
      <select value={f[k] ?? ''} onChange={(e) => setF({ ...f, [k]: e.target.value })}>
        <option value="">(pick)</option>{columns.map((c) => <option key={c}>{c}</option>)}
      </select>
    </label>
  );
  const tablePick = () => {
    const t = tables.find((x) => x.key === f.table);
    return (
      <>
        <label className="se-field">Table
          <select value={f.table ?? ''} onChange={(e) => setF({ ...f, table: e.target.value, tableColumn: '' })}>
            <option value="">(pick)</option>{tables.map((x) => <option key={x.key} value={x.key}>{x.name}</option>)}
          </select>
        </label>
        <label className="se-field">Table column
          <select value={f.tableColumn ?? ''} onChange={(e) => setF({ ...f, tableColumn: e.target.value })}>
            <option value="">(pick)</option>{t?.columns.map((c) => <option key={c.name}>{c.name}</option>)}
          </select>
        </label>
      </>
    );
  };
  const opt = (k: string) => (f[k]?.trim() ? f[k].trim() : undefined);
  const int = (k: string) => (opt(k) === undefined ? undefined : Number(opt(k)));
  const add = () => {
    const nextId = Math.max(0, ...list.map((a) => a.id)) + 1;
    const a: Assertion =
      kind === 'row_count' ? { id: nextId, kind, min: int('min'), max: int('max') }
      : kind === 'unique' ? { id: nextId, kind, columns: (f.columns ?? '').split(',').map((s) => s.trim()).filter(Boolean) }
      : kind === 'not_null' ? { id: nextId, kind, column: f.column ?? '' }
      : kind === 'range' ? { id: nextId, kind, column: f.column ?? '', min: opt('min'), max: opt('max') }
      : kind === 'relationship' ? { id: nextId, kind, column: f.column ?? '', table: f.table ?? '', tableColumn: f.tableColumn ?? '' }
      : kind === 'aggregate' ? { id: nextId, kind, agg: (f.agg || 'sum') as Agg, column: f.column ?? '', ...(opt('value') !== undefined ? { value: opt('value') } : { table: f.table, tableColumn: f.tableColumn }) }
      : { id: nextId, kind, sql: f.sql ?? '' };
    const p = problem(a, columns, r?.data ?? new Map());
    if (p) { setMsg(p); return; }
    onChange([...list, a]);
    setF(EMPTY);
    setMsg('Added. Run again to check it.');
  };

  return (
    <fieldset className="bp-form se-asserts">
      <legend>Assertions: what the query must do (optional)</legend>
      {list.length > 0 && (
        <ul>
          {list.map((a) => (
            <li key={a.id}>
              {KIND_LABEL[a.kind]}: {a.kind === 'custom' ? <code>{a.sql}</code> : describe(a, (k) => tables.find((t) => t.key === k)?.name ?? k)}{' '}
              <button type="button" className="btn" aria-label={`Remove assertion ${a.id}`} onClick={() => onChange(list.filter((x) => x.id !== a.id))}>Remove</button>
            </li>
          ))}
        </ul>
      )}
      {!r ? <p className="muted">Run the query once to pick its result columns here.</p> : (
        <div className="se-add">
          <label className="se-field">Kind
            <select id={`${id}-kind`} value={kind} onChange={(e) => { setKind(e.target.value as AssertionKind); setF(EMPTY); setMsg(''); }}>
              {(Object.keys(KIND_LABEL) as AssertionKind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
            </select>
          </label>
          {kind === 'row_count' && <>{field('min', 'At least', { type: 'number', min: 0 })}{field('max', 'At most', { type: 'number', min: 0 })}</>}
          {kind === 'unique' && field('columns', `Columns (comma-separated: ${columns.join(', ')})`)}
          {kind === 'not_null' && colPick('column', 'Column')}
          {kind === 'range' && <>{colPick('column', 'Column')}{field('min', 'Minimum')}{field('max', 'Maximum')}</>}
          {kind === 'relationship' && <>{colPick('column', 'Result column')}{tablePick()}</>}
          {kind === 'aggregate' && (
            <>
              <label className="se-field">Aggregate
                <select value={f.agg ?? 'sum'} onChange={(e) => setF({ ...f, agg: e.target.value })}>{['sum', 'count', 'min', 'max'].map((g) => <option key={g} value={g}>{g.toUpperCase()}</option>)}</select>
              </label>
              {colPick('column', 'of result column')}
              {field('value', 'equals this number, or…')}
              {tablePick()}
            </>
          )}
          {kind === 'custom' && (
            <label className="se-field se-wide">A SELECT over <code>result</code> (and the tables) returning the rows that break your rule
              <textarea rows={3} spellCheck={false} value={f.sql ?? ''} onChange={(e) => setF({ ...f, sql: e.target.value })} placeholder="SELECT * FROM result WHERE revenue < 0" />
            </label>
          )}
          <button type="button" className="btn" onClick={add}>Add assertion</button>
          <span role="status" className="muted">{msg}</span>
        </div>
      )}
    </fieldset>
  );
}

function ReportView({ ctx, edited, onData }: { ctx: Ctx; edited: boolean; onData: (d: Dataset | null) => void }) {
  const { r } = ctx;
  const [shown, setShown] = useState<Set<Severity>>(new Set(SEVERITIES));
  const found = new Set(r.cases.map((c) => c.risk.rule));
  const count = (s: Severity) => r.cases.filter((c) => c.risk.severity === s).length;
  const rules = r.checks.length + (r.reference ? 1 : 0);
  const bad = r.cases.filter((c) => isBroken(c.verdicts));
  return (
    <section aria-label="Edge cases" aria-live="polite">
      <h2>{r.cases.length ? `${r.cases.length} risk${r.cases.length > 1 ? 's' : ''} to test` : 'No risky patterns found'}</h2>
      {r.unsupported.length > 0 && <p role="alert">Not supported here: {r.unsupported.join('; ')}. Results may be incomplete.</p>}
      {r.guessed.length > 0 && <p className="muted">Types guessed from names and usage: {r.guessed.join(', ')}. Add CREATE TABLE statements to set them.</p>}
      {r.checks.filter((c) => c.error).map((c, i) => <p key={i} role="alert">Assertion not run ({c.label}): {c.error}</p>)}
      {rules > 0 && (
        <p className={`se-verdict ${isBroken(r.baseVerdicts) || bad.length ? 'bad' : 'good'}`}>
          {isBroken(r.baseVerdicts) ? '✕ Incorrect on the base data. ' : '✓ The base data passes every assertion. '}
          {bad.length ? `✕ ${bad.length} edge case${bad.length > 1 ? 's' : ''} make the query incorrect (marked below).` : r.cases.some((c) => c.verdicts) ? '✓ No edge case breaks an assertion.' : ''}
        </p>
      )}
      <details open={edited || undefined}>
        <summary>Base data and result ({'error' in r.base ? 'the query failed' : `${r.base.rows.length} row${r.base.rows.length === 1 ? '' : 's'}`}){edited ? ', with your edits' : ''}</summary>
        <EditableData data={r.data} edited={edited} onRun={onData} />
        <ResultView label="Result on the base data" res={r.base} />
        <VerdictsView v={r.baseVerdicts} />
        <p><button type="button" className="btn" onClick={() => download('edge-case-base.sql', toSqlScript(r, r.data, 'base data'), 'text/plain')}>Download test (.sql)</button></p>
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
      <ol className="lm-findings">{r.cases.filter((c) => shown.has(c.risk.severity)).map((c, i) => <CaseView key={i} c={c} ctx={ctx} />)}</ol>
      <p className="muted">Not found in this query: {RULES.filter((x) => !found.has(x.id)).map((x) => `${x.id} ${x.title}`).join('; ') || 'none'}.</p>
    </section>
  );
}

function CaseView({ c, ctx }: { c: Case; ctx: Ctx }) {
  const r = c.risk;
  const broke = isBroken(c.verdicts);
  const [small, setSmall] = useState<{ data: Dataset; removed: number; runs: number; verdicts: Verdict[] } | { error: string } | null>(null);
  const [shrinking, setShrinking] = useState(false);
  const doShrink = async () => {
    setShrinking(true);
    const res = await ctx.mods.investigate.shrink(ctx.r, c, ctx.mods.engine.browserDb(BASE)).catch((e) => ({ error: String((e as Error).message ?? e) }));
    setSmall(res);
    setShrinking(false);
  };
  return (
    <li className={`lm-finding sev-${r.severity === 'info' ? 'low' : r.severity}`}>
      <div className="lm-head">
        <strong>{r.title}</strong>
        <span className="tag">{r.rule}</span>
        <span className="tag certain">{r.severity}</span>
        {r.line && <span className="tag">line {r.line}</span>}
        {c.result && <span className="tag">{c.changed ? '≠ result changed' : '= same result'}</span>}
        {broke && <span className="tag se-bad">✕ incorrect</span>}
      </div>
      <p>{r.detail}</p>
      <p className="muted">{r.why}</p>
      <p><strong>Fix:</strong> {r.fix}</p>
      {c.change && !c.result && <p className="muted">{c.change}</p>}
      {c.change && c.result && (
        <details open={broke || undefined}>
          <summary>Edge case: {c.change}</summary>
          <div className="se-compare">
            <ResultView label="Base data" res={ctx.r.base} />
            <ResultView label="With the edge case" res={c.result} />
          </div>
          {c.verdicts && <VerdictsView v={c.verdicts} />}
          {c.data && <details><summary>Edge-case data</summary><DataView d={c.data} /></details>}
          <p className="lm-actions">
            {broke && <button type="button" className="btn" disabled={shrinking} onClick={doShrink}>{shrinking ? 'Shrinking…' : 'Shrink to the smallest failing data'}</button>}
            {c.data && <button type="button" className="btn" onClick={() => download(`edge-case-${r.rule}.sql`, toSqlScript(ctx.r, c.data!, `${r.rule} ${r.title}: ${c.change}`), 'text/plain')}>Download test (.sql)</button>}
          </p>
          {small && 'error' in small && <p role="alert">✕ {small.error}</p>}
          {small && !('error' in small) && (
            <div className="se-small">
              <p>{small.removed ? `Removed ${small.removed} base row${small.removed > 1 ? 's' : ''} (${small.runs} runs). These tables pass without the edge case and still break with it:` : 'No row can be removed without the failure going away (or the edge case stops being its cause).'}</p>
              <DataView d={small.data} />
              <VerdictsView v={small.verdicts} />
              <button type="button" className="btn" onClick={() => download(`edge-case-${r.rule}-smallest.sql`, toSqlScript(ctx.r, small.data, `${r.rule} ${r.title}, smallest failing data`), 'text/plain')}>Download smallest test (.sql)</button>
            </div>
          )}
        </details>
      )}
    </li>
  );
}

function VerdictsView({ v }: { v: Verdict[] }) {
  if (!v.length) return null;
  return (
    <ul className="se-verdicts">
      {v.map((x, i) => {
        const n = x.failing && !('error' in x.failing) ? x.failing.rows.length : 0;
        return (
          <li key={i}>
            {x.error ? <>! Couldn't check “{x.label}”: {x.error}</> : n ? <>✕ Breaks “{x.label}”:</> : <>✓ Holds: {x.label}</>}
            {n > 0 && x.failing && <ResultView label={x.id === 'reference' ? 'Rows that differ' : 'Rows that break it'} res={x.failing} />}
          </li>
        );
      })}
    </ul>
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

/** The base tables as text inputs: NULL means NULL; the edge cases are then applied on top of the edited tables. */
function EditableData({ data, edited, onRun }: { data: Dataset; edited: boolean; onRun: (d: Dataset | null) => void }) {
  const toText = (d: Dataset) => new Map([...d].map(([k, t]) => [k, t.rows.map((r) => r.map((v) => (v === null ? 'NULL' : String(v))))]));
  const [cells, setCells] = useState(() => toText(data));
  const [dirty, setDirty] = useState(false);
  const edit = (k: string, f: (rows: string[][]) => string[][]) => { setCells((m) => new Map(m).set(k, f(m.get(k)!.map((r) => [...r])))); setDirty(true); };
  const apply = () => onRun(new Map([...data].map(([k, t]) => [k, { ...t, rows: cells.get(k)!.map((r) => r.map((v, i) => parseCell(v, t.columns[i].type))) }])));
  return (
    <div className="se-edit">
      <p className="muted">Edit any cell (type NULL for a NULL), add or delete rows, then run again: every edge case is applied on top of your tables.</p>
      {[...data.values()].map((t) => (
        <div key={t.key} className="se-grid">
          <table className="bp-table">
            <caption>{t.schema ? `${t.schema}.` : ''}{t.name}</caption>
            <thead><tr>{t.columns.map((c) => <th key={c.name} scope="col">{c.name} <span className="muted">{c.type}</span></th>)}<th scope="col"><span className="sr-only">Delete</span></th></tr></thead>
            <tbody>
              {cells.get(t.key)!.map((row, i) => (
                <tr key={i}>
                  {row.map((v, j) => (
                    <td key={j}><input className="se-cell" aria-label={`${t.name} row ${i + 1} ${t.columns[j].name}`} value={v} onChange={(e) => edit(t.key, (rows) => { rows[i][j] = e.target.value; return rows; })} /></td>
                  ))}
                  <td><button type="button" className="btn" aria-label={`Delete ${t.name} row ${i + 1}`} onClick={() => edit(t.key, (rows) => rows.filter((_, x) => x !== i))}>✕</button></td>
                </tr>
              ))}
            </tbody>
          </table>
          <button type="button" className="btn" onClick={() => edit(t.key, (rows) => [...rows, t.columns.map(() => 'NULL')])}>Add a row to {t.name}</button>
        </div>
      ))}
      <p className="lm-actions">
        <button type="button" className="btn primary" disabled={!dirty} onClick={apply}>Run with these tables</button>
        {edited && <button type="button" className="btn" onClick={() => onRun(null)}>Use generated data again</button>}
      </p>
    </div>
  );
}
