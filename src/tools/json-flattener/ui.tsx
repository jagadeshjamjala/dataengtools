import { useDeferredValue, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ToolUIProps } from '../../components/ToolMount';
import { toolById, toolUrl } from '../../registry';
import { JsonError, parseRecords, type Parsed } from './logic/json';
import { flagsOf, inferSchema, roleOf, walk, type Flag, type Kind, type Node } from './logic/infer';
import { crossProducts, defaultChoice, plan, preview, type Choice } from './logic/flatten';
import { DIALECT_NAME, toSql, type Dialect } from './logic/sql';
import { COLLAPSE_LEAVES, FULL_LIMIT, RECORD_LIMIT, SAMPLE_BYTES } from './logic/limits';
import { EXAMPLE } from './fixtures';

const BASE = import.meta.env.BASE_URL;
type Failure = { what: string; line: number; column: number } | string;
const n0 = (n: number) => n.toLocaleString('en-US');
const pct = (a: number, b: number) => (b ? `${+((100 * a) / b).toFixed(1)}%` : '–');
const MB = 1024 * 1024;

const FLAG_TEXT: Record<Flag, string> = {
  mixed: 'mixed types: output as text',
  sparse: 'sparse: in under 5% of records',
  bigint: 'big integer: kept as text, no digit lost',
  key: 'key needs quoting',
  deep: 'deeper than 10 levels: kept as JSON text',
};

export default function JsonFlattener({ initialInput }: ToolUIProps) {
  const id = useId();
  const [text, setText] = useState(initialInput?.files?.length ? '' : initialInput?.text ?? '');
  const [file, setFile] = useState<{ name: string; size: number; parsed?: Parsed; error?: Failure } | null>(null);
  const [choice, setChoice] = useState<Choice>({ selected: new Set(), exploded: new Set(), outer: true });
  const [dialect, setDialect] = useState<Dialect>('snowflake');
  const [names, setNames] = useState({ table: 'orders_raw', column: 'payload', target: 'orders_flat' });
  const [parsedCol, setParsedCol] = useState(false);
  const [tab, setTab] = useState<'select' | 'ctas'>('select');
  const [query, setQuery] = useState('');
  const [copied, setCopied] = useState('');
  const [ready, setReady] = useState(false); // set after hydration; tests wait for data-ready
  const worker = useRef<Worker | null>(null);
  const exampleNext = useRef(false);
  useEffect(() => setReady(true), []);
  useEffect(() => () => worker.current?.terminate(), []);

  const choose = (f: File | undefined) => {
    if (!f) return;
    setText('');
    setFile({ name: f.name, size: f.size });
    if (f.size === 0) return setFile({ name: f.name, size: 0, error: `${f.name} is empty.` });
    worker.current?.terminate();
    const w = new Worker(new URL('./flatten.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e) => setFile((cur) => (cur?.name === f.name ? { ...cur, ...e.data } : cur));
    w.postMessage(f);
    worker.current = w;
  };
  useEffect(() => { if (initialInput?.files?.[0]) choose(initialInput.files[0]); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Pasted text is parsed here (it is small); files go through the worker.
  const deferred = useDeferredValue(text);
  const pasted = useMemo((): { parsed?: Parsed; error?: Failure } | null => {
    if (!deferred.trim()) return null;
    try { return { parsed: parseRecords(deferred, RECORD_LIMIT) }; } catch (e) {
      return { error: e instanceof JsonError ? { what: e.what, line: e.line, column: e.column } : String(e) };
    }
  }, [deferred]);
  const source = file ?? pasted;
  const parsed = source?.parsed;
  const root = useMemo(() => (parsed ? inferSchema(parsed.records) : null), [parsed]);

  useEffect(() => {
    if (!root) return;
    const c = defaultChoice(root);
    if (exampleNext.current) {
      const items = walk(root).find((x) => x.segs.length === 1 && x.segs[0] === 'items');
      if (items) c.exploded.add(items.id);
      exampleNext.current = false;
    }
    setChoice(c);
  }, [root]);

  const p = useMemo(() => (root ? plan(root, choice) : null), [root, choice]);
  const view = useMemo(() => (p && parsed ? preview(p, parsed.records) : null), [p, parsed]);
  const crosses = useMemo(() => (p && parsed ? crossProducts(p, parsed.records) : []), [p, parsed]);
  const out = useMemo(() => (p ? toSql(p, { dialect, ...names, parsed: parsedCol }) : null), [p, dialect, names, parsedCol]);
  const leaves = root ? walk(root).filter((x) => roleOf(x) !== 'object').length : 0;

  const toggle = (key: 'selected' | 'exploded', nodeId: string) =>
    setChoice((c) => { const s = new Set(c[key]); if (!s.delete(nodeId)) s.add(nodeId); return { ...c, [key]: s }; });

  const copy = async (s: string, what: string) => {
    try { await navigator.clipboard.writeText(s); setCopied(`Copied the ${what}.`); } catch { setCopied('Copy failed: your browser blocked clipboard access.'); }
  };
  const example = () => { exampleNext.current = true; setFile(null); setText(EXAMPLE); };
  const joinTool = toolUrl(toolById('join-explosion')!, BASE);
  const sql = out && 'select' in out ? (tab === 'select' ? out.select : out.ctas) : '';

  return (
    <div className="lm jf" data-ready={ready || undefined}>
      <div className="mm-files">
        <div>
          <label htmlFor={`${id}-paste`} className="lm-label">JSON: one object, an array of objects, or one object per line (NDJSON)</label>
          <textarea id={`${id}-paste`} rows={8} spellCheck={false} value={text} onChange={(e) => { setFile(null); setText(e.target.value); }} />
        </div>
        <div className="paste mm-drop" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); choose(e.dataTransfer.files[0]); }}>
          <label htmlFor={`${id}-file`}>Or a JSON file (.json, .jsonl, .ndjson)</label>
          <input id={`${id}-file`} type="file" accept=".json,.jsonl,.ndjson,application/json" onChange={(e) => { choose(e.target.files?.[0]); e.target.value = ''; }} />
          <p className="muted">{file ? `${file.name}: ${n0(file.size)} bytes${!file.parsed && !file.error ? ', reading…' : ''}` : 'Drop a file here.'}</p>
        </div>
      </div>
      <p className="dk-note">Don't paste customer data you aren't allowed to handle. It stays in this tab, but <a href={toolUrl(toolById('data-masking')!, BASE)!}>Data Masking Studio</a> can mask it first.</p>

      <div className="lm-actions">
        <button type="button" className="btn" onClick={example}>Try an example</button>
        <span role="status" className="muted">{copied}</span>
      </div>

      {source?.error && <ParseError error={source.error} />}
      {file && file.size > FULL_LIMIT && <p className="bp-note">This file is {n0(Math.round(file.size / MB))} MB, so only its first {SAMPLE_BYTES / MB} MB are read: the schema and the preview come from that sample.</p>}

      {parsed && root && p && view && (
        <>
          <p role="status">
            {parsed.records.length < parsed.total || parsed.truncated
              ? `Schema inferred from ${n0(parsed.records.length)} of ${parsed.truncated ? `at least ${n0(parsed.total)}` : n0(parsed.total)} records.`
              : `Schema inferred from all ${n0(parsed.total)} record${parsed.total === 1 ? '' : 's'}.`}
          </p>

          <section aria-labelledby={`${id}-fields`}>
            <h2 id={`${id}-fields`}>1. Fields</h2>
            <p className="muted">Tick the fields to keep. Explode an array to turn each of its elements into a row.</p>
            {leaves > COLLAPSE_LEAVES && (
              <label className="se-field">Find a path ({n0(leaves)} paths)<input type="search" value={query} onChange={(e) => setQuery(e.target.value)} /></label>
            )}
            {query.trim()
              ? <ul className="jf-tree">{walk(root).filter((x) => x.segs.length && pathText(x).toLowerCase().includes(query.trim().toLowerCase())).slice(0, 200).map((x) => <NodeRow key={x.id} n={x} choice={choice} toggle={toggle} flat />)}</ul>
              : <ul className="jf-tree"><NodeRow n={root} choice={choice} toggle={toggle} collapsed={leaves > COLLAPSE_LEAVES} /></ul>}
          </section>

          <section aria-labelledby={`${id}-rows`}>
            <h2 id={`${id}-rows`}>2. Rows</h2>
            <label className="jf-check">
              <input type="checkbox" checked={choice.outer} onChange={(e) => setChoice((c) => ({ ...c, outer: e.target.checked }))} />
              Keep records whose exploded array is empty or missing (one row with NULLs)
            </label>
            <p><strong>1 record becomes ~{+view.perRecord.toFixed(2)} rows</strong> ({n0(view.total)} rows from {n0(parsed.records.length)} records).</p>
            {crosses.map((c) => (
              <div key={c.arrays.map((a) => a.alias).join()} className="dk-conflicts" role="alert">
                <p>
                  <strong>Warning: cross product.</strong> {c.arrays.map((a) => pathText(a.node)).join(' and ')} are both exploded, so every element of one is
                  paired with every element of the other: {n0(c.rows)} rows from these arrays in the sample
                  {c.example && <> (one record with {c.example.lengths.join(' and ')} elements becomes {c.example.lengths.join(' × ')} = {n0(c.example.rows)} rows)</>}.
                </p>
                <p>Explode one at a time, or make one table per array and join them on the record's key. {joinTool && <a href={joinTool}>Join Explosion Detective</a>} shows how a join like this inflates totals.</p>
              </div>
            ))}
          </section>

          <section aria-labelledby={`${id}-preview`}>
            <h2 id={`${id}-preview`}>3. Preview</h2>
            {p.columns.length ? (
              <div className="se-grid" tabIndex={0} role="region" aria-label="Preview rows">
                <table className="bp-table">
                  <caption>First {Math.min(50, view.total)} of {n0(view.total)} rows</caption>
                  <thead><tr>{p.columns.map((c) => <th key={c.name} scope="col">{c.name} <span className="muted">{c.type}</span></th>)}</tr></thead>
                  <tbody>{view.rows.map((r, i) => <tr key={i}>{r.map((v, j) => <td key={j}>{v === null ? <em className="muted">NULL</em> : v}</td>)}</tr>)}</tbody>
                </table>
              </div>
            ) : <p>Tick at least one field.</p>}
          </section>

          <section aria-labelledby={`${id}-sql`}>
            <h2 id={`${id}-sql`}>4. SQL</h2>
            <div className="bp-form">
              <label>Warehouse
                <select value={dialect} onChange={(e) => setDialect(e.target.value as Dialect)}>
                  {(Object.keys(DIALECT_NAME) as Dialect[]).map((d) => <option key={d} value={d}>{DIALECT_NAME[d]}</option>)}
                </select>
              </label>
              <label>Table<input value={names.table} spellCheck={false} onChange={(e) => setNames((x) => ({ ...x, table: e.target.value }))} /></label>
              <label>JSON column<input value={names.column} spellCheck={false} onChange={(e) => setNames((x) => ({ ...x, column: e.target.value }))} /></label>
              <label>Column holds
                <select value={parsedCol ? 'parsed' : 'text'} onChange={(e) => setParsedCol(e.target.value === 'parsed')}>
                  <option value="text">JSON text (a string)</option>
                  <option value="parsed">{dialect === 'bigquery' ? 'JSON type' : dialect === 'duckdb' ? 'JSON type' : 'VARIANT'}</option>
                </select>
              </label>
              <label>New table (CREATE TABLE AS)<input value={names.target} spellCheck={false} onChange={(e) => setNames((x) => ({ ...x, target: e.target.value }))} /></label>
            </div>
            {out && 'error' in out ? <p role="alert">✕ {out.error}</p> : out && (
              <>
                <div className="mm-mode" role="group" aria-label="Statement">
                  <button type="button" className="btn" aria-pressed={tab === 'select'} onClick={() => setTab('select')}>SELECT</button>
                  <button type="button" className="btn" aria-pressed={tab === 'ctas'} onClick={() => setTab('ctas')}>CREATE TABLE AS</button>
                  <button type="button" className="btn primary" onClick={() => copy(sql, tab === 'select' ? 'SELECT' : 'CREATE TABLE statement')}>Copy {tab === 'select' ? 'SELECT' : 'CREATE TABLE'}</button>
                </div>
                <pre className="bp-pre" tabIndex={0} aria-label={`${DIALECT_NAME[dialect]} SQL`}><code>{sql}</code></pre>
                {out.notes.length > 0 && <ul className="muted">{out.notes.map((x) => <li key={x}>{x}</li>)}</ul>}
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
}

function ParseError({ error }: { error: Failure }) {
  if (typeof error === 'string') return <p role="alert">✕ {error}</p>;
  return <p role="alert">✕ This isn't valid JSON: {error.what} at line {n0(error.line)}, column {n0(error.column)}.</p>;
}

const segName = (n: Node) => (n.segs.length ? (n.segs.at(-1) === null ? '[each element]' : (n.segs.at(-1) as string)) : '(each record)');
const pathText = (n: Node) => n.segs.map((s) => (s === null ? '[]' : s)).join('.').replace(/\.\[\]/g, '[]') || '(record)';
const kinds = (n: Node) => (Object.keys(n.kinds) as Kind[]).filter((k) => k !== 'null').join(' / ') || 'null';

function NodeRow({ n, choice, toggle, collapsed, flat }: { n: Node; choice: Choice; toggle: (k: 'selected' | 'exploded', id: string) => void; collapsed?: boolean; flat?: boolean }) {
  const role = roleOf(n);
  const flags = flagsOf(n);
  const exploded = choice.exploded.has(n.id);
  const label = flat ? pathText(n) : segName(n);
  const stats = (
    <span className="muted jf-stats">
      {' '}{kinds(n)}{n.segs.length > 0 && <> · present {pct(n.seen, n.of)}</>}{n.nulls > 0 && <> · null {pct(n.nulls, n.seen)}</>}
      {n.arr && <> · length {n.arr.min}–{n.arr.max}, avg {+(n.arr.sum / n.arr.count).toFixed(1)}</>}
      {role !== 'object' && role !== 'array' && n.examples.length > 0 && <> · e.g. {n.examples.map((x, i) => <code key={i} className="jf-ex">{x}</code>)}</>}
    </span>
  );
  const tags = flags.map((f) => <span key={f} className="tag">⚠ {FLAG_TEXT[f]}</span>);
  const head = role === 'object'
    ? <span><strong>{label}</strong>{stats} {tags}</span>
    : (
      <span>
        {!(role === 'array' && exploded) && (
          <label className="jf-check"><input type="checkbox" checked={choice.selected.has(n.id)} onChange={() => toggle('selected', n.id)} /> <strong>{label}</strong>{role === 'array' ? ' (as JSON text)' : ''}</label>
        )}
        {role === 'array' && exploded && <strong>{label}</strong>}
        {role === 'array' && <> <button type="button" className="btn jf-explode" aria-pressed={exploded} onClick={() => toggle('exploded', n.id)}>{exploded ? 'Exploded: a row per element' : 'Explode'}</button></>}
        {stats} {tags}
      </span>
    );
  if (flat) return <li>{head}</li>;
  const kids = role === 'object' ? n.children : role === 'array' && exploded ? [n.children[0]] : [];
  const inside = role === 'array' && !exploded && n.children[0] && roleOf(n.children[0]) === 'object' ? n.children[0].children.length : 0;
  if (!kids.length) return <li>{head}{inside > 0 && <span className="muted"> ({inside} fields inside: explode to choose them)</span>}</li>;
  // The record root: just its fields.
  const list = <ul className="jf-tree">{kids.map((c) => <NodeRow key={c.id} n={c} choice={choice} toggle={toggle} collapsed={collapsed} />)}</ul>;
  if (!n.segs.length && role === 'object') return <>{kids.map((c) => <NodeRow key={c.id} n={c} choice={choice} toggle={toggle} collapsed={collapsed} />)}</>;
  // Only objects fold: their heading has no controls (a control inside <summary> would also fold it).
  if (role !== 'object') return <li>{head}{list}</li>;
  return <li><details open={!collapsed}><summary>{head}</summary>{list}</details></li>;
}
