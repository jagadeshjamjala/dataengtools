import { useEffect, useId, useMemo, useState } from 'react';
import type { ToolUIProps } from '../../components/ToolMount';
import { toolById, toolUrl } from '../../registry';
import { NotParquet, readFooter, type Footer } from './logic/footer';
import { columns, drift, findings, formatSize, median, schemaTree, THRESHOLDS, typeText, type Field, type Finding } from './logic/inspect';
import { DIALECT_NAME, toDdl, type Dialect } from './logic/ddl';
import { EXAMPLE_BASE64, EXAMPLE_NAME } from './fixtures/example';

const BASE = import.meta.env.BASE_URL;
type Item = { name: string; size: number; footer?: Footer; error?: string };
type Tab = 'summary' | 'schema' | 'columns' | 'rowgroups' | 'metadata' | 'ddl' | 'files';
const TABS: [Tab, string][] = [['summary', 'Summary'], ['schema', 'Schema'], ['columns', 'Columns'], ['rowgroups', 'Row groups'], ['metadata', 'Metadata'], ['ddl', 'DDL']];
const n0 = (n: number) => n.toLocaleString('en-US');
const pctText = (x: number) => `${+(x * 100).toFixed(1)}%`;

async function inspect(f: File): Promise<Item> {
  try {
    return { name: f.name, size: f.size, footer: await readFooter(f) };
  } catch (e) {
    return { name: f.name, size: f.size, error: e instanceof NotParquet ? e.message : `Couldn't read this file: ${(e as Error).message ?? e}` };
  }
}

export default function ParquetInspector({ initialInput }: ToolUIProps) {
  const id = useId();
  const [items, setItems] = useState<Item[]>([]);
  const [current, setCurrent] = useState(0);
  const [tab, setTab] = useState<Tab>('summary');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState('');
  const [ready, setReady] = useState(false); // set after hydration; tests wait for data-ready
  useEffect(() => setReady(true), []);

  const choose = async (files: File[]) => {
    if (!files.length) return;
    setBusy(true);
    const out = await Promise.all(files.map(inspect));
    setItems(out);
    setCurrent(0);
    setTab(out.length > 1 ? 'files' : 'summary');
    setBusy(false);
  };
  useEffect(() => { if (initialInput?.files?.length) void choose(initialInput.files); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const example = () => {
    const bytes = Uint8Array.from(atob(EXAMPLE_BASE64), (c) => c.charCodeAt(0));
    void choose([new File([bytes], EXAMPLE_NAME)]);
  };

  const item = items[current];
  const f = item?.footer;
  const found = useMemo(() => (f ? findings(f, item.size) : []), [f, item]);
  const cols = useMemo(() => (f ? columns(f) : []), [f]);
  const tree = useMemo(() => (f ? schemaTree(f) : []), [f]);
  const good = items.filter((x) => x.footer) as Required<Item>[];
  const tabs: [Tab, string][] = items.length > 1 ? [['files', `Files (${items.length})`], ...TABS] : TABS;

  const copy = async () => {
    if (!f) return;
    const md = [
      `# Parquet file: ${n0(f.rows)} rows, ${n0(cols.length)} columns, ${formatSize(item.size)}`,
      `Row groups: ${f.rowGroups.length}. Codecs: ${[...new Set(cols.flatMap((c) => c.codecs))].join(', ')}. Writer: ${f.createdBy ?? 'not recorded'}.`,
      '', ...found.flatMap((x) => [`## ${x.id} ${x.title} (${x.severity}, ${x.certainty === 'certain' ? 'certain' : 'check this'}${x.guidance ? ', guidance' : ''})`, x.what, `Why: ${x.why}`, `Fix: ${x.fix}`, ...(x.columns?.length ? [`Columns: ${x.columns.join(', ')}`] : []), '']),
      found.length ? '' : 'No findings.',
    ].join('\n');
    try { await navigator.clipboard.writeText(md); setCopied('Copied the summary and findings (no values from the file).'); } catch { setCopied('Copy failed: your browser blocked clipboard access.'); }
  };

  return (
    <div className="lm pq" data-ready={ready || undefined}>
      <div className="paste mm-drop" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void choose([...e.dataTransfer.files]); }}>
        <label htmlFor={`${id}-file`}>Parquet files (one, or several to compare)</label>
        <input id={`${id}-file`} type="file" multiple accept=".parquet,.parq,.pq" onChange={(e) => { void choose([...(e.target.files ?? [])]); e.target.value = ''; }} />
        <p className="muted">Only the footer at the end of each file is read, so a 10 GB file opens instantly. Nothing is uploaded.</p>
      </div>
      <div className="lm-actions">
        <button type="button" className="btn" onClick={example}>Try an example</button>
        <button type="button" className="btn primary" onClick={copy} disabled={!f}>Copy summary as Markdown</button>
        <span role="status" className="muted">{busy ? 'Reading footers…' : copied}</span>
      </div>

      {items.length > 1 && (
        <div className="se-field">
          <label htmlFor={`${id}-pick`}>File</label>
          <select id={`${id}-pick`} value={current} onChange={(e) => setCurrent(+e.target.value)}>
            {items.map((x, i) => <option key={i} value={i}>{x.name}{x.error ? ' (not readable)' : ''}</option>)}
          </select>
        </div>
      )}
      {item?.error && <p role="alert">✕ {item.name}: {item.error}</p>}

      {(f || items.length > 1) && (
        <>
          <div className="mm-mode pq-tabs" role="group" aria-label="View">
            {tabs.map(([t, label]) => <button key={t} type="button" className="btn" aria-pressed={tab === t} onClick={() => setTab(t)}>{label}</button>)}
          </div>
          <section aria-label={tabs.find(([t]) => t === tab)?.[1]}>
            {tab === 'files' && <Files items={items} good={good} />}
            {f && tab === 'summary' && <Summary f={f} size={item.size} cols={cols.length} codecs={[...new Set(cols.flatMap((c) => c.codecs))]} found={found} />}
            {f && tab === 'schema' && <ul className="jf-tree pq-schema">{tree.map((x) => <SchemaRow key={x.name} x={x} />)}</ul>}
            {f && tab === 'columns' && <Columns cols={cols} />}
            {f && tab === 'rowgroups' && <RowGroups f={f} />}
            {f && tab === 'metadata' && <Metadata f={f} />}
            {f && tab === 'ddl' && <Ddl tree={tree} name={item.name} />}
          </section>
        </>
      )}
    </div>
  );
}

function Summary({ f, size, cols, codecs, found }: { f: Footer; size: number; cols: number; codecs: string[]; found: Finding[] }) {
  return (
    <>
      <dl className="lm-compare">
        <dt>Rows</dt><dd>{n0(f.rows)}</dd>
        <dt>Columns</dt><dd>{n0(cols)}</dd>
        <dt>File size</dt><dd>{formatSize(size)}</dd>
        <dt>Row groups</dt><dd>{n0(f.rowGroups.length)}</dd>
        <dt>Compression</dt><dd>{codecs.join(', ') || '–'}</dd>
        <dt>Written by</dt><dd>{f.createdBy ?? 'not recorded'}</dd>
        <dt>Footer</dt><dd>{formatSize(f.footerBytes)}{f.version ? `, format version ${f.version}` : ''}</dd>
      </dl>
      <h2>{found.length ? `${found.length} finding${found.length > 1 ? 's' : ''}` : 'No findings'}</h2>
      <p className="muted">Size thresholds are guidance, not rules (small file under {formatSize(THRESHOLDS.smallFile)}, small row groups under {formatSize(THRESHOLDS.smallRowGroup)}, huge over {formatSize(THRESHOLDS.hugeRowGroup)}).</p>
      <ol className="lm-findings">
        {found.map((x) => (
          <li key={x.id} className={`lm-finding sev-${x.severity}`}>
            <div className="lm-head">
              <strong>{x.title}</strong>
              <span className="tag">{x.id}</span>
              <span className="tag">{x.severity} severity</span>
              <span className={`tag${x.certainty === 'certain' ? ' certain' : ''}`}>{x.certainty === 'certain' ? 'certain' : 'check this'}</span>
              {x.guidance && <span className="tag">guidance</span>}
            </div>
            <p>{x.what}</p>
            {x.columns && <p className="muted">Columns: {x.columns.join(', ')}</p>}
            <p><em>Why it matters:</em> {x.why}</p>
            <p><em>Fix:</em> {x.fix}</p>
          </li>
        ))}
      </ol>
    </>
  );
}

function SchemaRow({ x }: { x: Field }) {
  return (
    <li>
      <strong>{x.name}</strong> <span className="muted">{typeText(x.el)} · {x.el.repetition ?? 'required'}</span>
      {x.children.length > 0 && <ul className="jf-tree">{x.children.map((c) => <SchemaRow key={c.name} x={c} />)}</ul>}
    </li>
  );
}

function Columns({ cols }: { cols: ReturnType<typeof columns> }) {
  const sorted = [...cols].sort((a, b) => b.compressed - a.compressed);
  return (
    <div className="se-grid" tabIndex={0} role="region" aria-label="Columns by size">
      <table className="bp-table">
        <caption>Columns by size on disk: which ones make this file big</caption>
        <thead><tr>{['Column', 'Type', 'Compressed', 'Uncompressed', '% of file', 'Ratio', 'Codec', 'Encodings', 'Nulls', 'Min', 'Max', 'Distinct'].map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
        <tbody>
          {sorted.map((c) => (
            <tr key={c.path.join('.')}>
              <th scope="row">{c.path.join('.')}</th>
              <td>{typeText(c.el)}</td>
              <td>{formatSize(c.compressed)}</td>
              <td>{formatSize(c.uncompressed)}</td>
              <td>{pctText(c.share)}</td>
              <td>{c.ratio ? `${c.ratio.toFixed(1)}×` : '–'}</td>
              <td>{c.codecs.join(', ')}</td>
              <td>{c.encodings.join(', ')}</td>
              <td>{c.nulls === undefined ? <em className="muted">not recorded</em> : n0(c.nulls)}</td>
              <td>{c.min ?? <em className="muted">none</em>}</td>
              <td>{c.max ?? <em className="muted">none</em>}</td>
              <td>{c.distinct === undefined ? '–' : n0(c.distinct)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function RowGroups({ f }: { f: Footer }) {
  const max = Math.max(1, ...f.rowGroups.map((r) => r.compressed));
  return (
    <ol className="pq-rgs">
      {f.rowGroups.map((r, i) => (
        <li key={i}>
          <span>Row group {i + 1}: {n0(r.rows)} rows, {formatSize(r.compressed)} on disk ({formatSize(r.uncompressed)} uncompressed)</span>
          <span className="pq-bar" aria-hidden="true"><span style={{ width: `${(100 * r.compressed) / max}%` }} /></span>
        </li>
      ))}
    </ol>
  );
}

function Metadata({ f }: { f: Footer }) {
  if (!f.kv.length) return <p>No key-value metadata in this file.</p>;
  const pretty = (v = '') => { try { return JSON.stringify(JSON.parse(v), null, 2); } catch { return v; } };
  return (
    <>
      {f.kv.map((k, i) => (
        <details key={i} className="lm-ddl">
          <summary><strong>{k.key}</strong> <span className="muted">({formatSize(k.value?.length ?? 0)})</span></summary>
          <pre className="bp-pre" tabIndex={0}><code>{(k.value ?? '').length > 200_000 ? `${pretty(k.value).slice(0, 200_000)}\n… (cut at 200,000 characters)` : pretty(k.value)}</code></pre>
        </details>
      ))}
    </>
  );
}

function Ddl({ tree, name }: { tree: Field[]; name: string }) {
  const [dialect, setDialect] = useState<Dialect>('snowflake');
  const [table, setTable] = useState(() => name.replace(/\.[^.]*$/, '').replace(/[^A-Za-z0-9_]+/g, '_').replace(/^(\d)/, 't_$1') || 'my_table');
  const [copied, setCopied] = useState('');
  const out = toDdl(tree, table, dialect);
  return (
    <>
      <div className="bp-form">
        <label>Warehouse
          <select value={dialect} onChange={(e) => setDialect(e.target.value as Dialect)}>
            {(Object.keys(DIALECT_NAME) as Dialect[]).map((d) => <option key={d} value={d}>{DIALECT_NAME[d]}</option>)}
          </select>
        </label>
        <label>Table name<input value={table} spellCheck={false} onChange={(e) => setTable(e.target.value)} /></label>
      </div>
      {'error' in out ? <p role="alert">✕ {out.error}</p> : (
        <>
          <div className="lm-actions">
            <button type="button" className="btn primary" onClick={async () => { try { await navigator.clipboard.writeText(out.sql); setCopied('Copied the CREATE TABLE.'); } catch { setCopied('Copy failed: your browser blocked clipboard access.'); } }}>Copy DDL</button>
            <span role="status" className="muted">{copied}</span>
          </div>
          <pre className="bp-pre" tabIndex={0} aria-label={`${DIALECT_NAME[dialect]} DDL`}><code>{out.sql}</code></pre>
        </>
      )}
    </>
  );
}

function Files({ items, good }: { items: Item[]; good: Required<Item>[] }) {
  const sizes = items.map((x) => x.size);
  const small = items.filter((x) => x.size < THRESHOLDS.smallFile).length;
  const d = drift(good.map((x) => ({ name: x.name, footer: x.footer })));
  const sd = toolUrl(toolById('schema-drift')!, BASE);
  return (
    <>
      <dl className="lm-compare">
        <dt>Files</dt><dd>{n0(items.length)}{items.length > good.length ? ` (${items.length - good.length} not readable)` : ''}</dd>
        <dt>Total size</dt><dd>{formatSize(sizes.reduce((a, b) => a + b, 0))}</dd>
        <dt>Median file</dt><dd>{formatSize(median(sizes))}</dd>
        <dt>Rows</dt><dd>{n0(good.reduce((a, x) => a + x.footer.rows, 0))}</dd>
      </dl>
      {small > 0 && <p className="lm-finding sev-low"><strong>PQ01 Small files:</strong> {n0(small)} of {n0(items.length)} files are under {formatSize(THRESHOLDS.smallFile)}. Many small files slow every query that reads them; compact them (guidance, not a rule).</p>}
      <h2>Schema across files</h2>
      {good.length < 2 ? <p>Needs two readable files.</p> : !d.length ? <p>Every file has the same columns, types and nullability as {good[0].name}.</p> : (
        <>
          <p>Compared with the first file, <strong>{good[0].name}</strong>:</p>
          <ul>
            {d.map((x) => (
              <li key={x.file}>
                <strong>{x.file}</strong>
                <ul>
                  {x.added.length > 0 && <li>Added: {x.added.join(', ')}</li>}
                  {x.removed.length > 0 && <li>Removed: {x.removed.join(', ')}</li>}
                  {x.changed.map((c) => <li key={c.name}>Type of {c.name}: {c.from} → {c.to}</li>)}
                  {x.nullability.map((c) => <li key={`n-${c.name}`}>Nullability of {c.name}: {c.from} → {c.to}</li>)}
                </ul>
              </li>
            ))}
          </ul>
          {sd && <p>What breaks for readers of the old schema? <a href={sd}>Schema Drift Investigator</a> rates each change.</p>}
        </>
      )}
      {items.filter((x) => x.error).map((x) => <p key={x.name} role="alert">✕ {x.name}: {x.error}</p>)}
    </>
  );
}
