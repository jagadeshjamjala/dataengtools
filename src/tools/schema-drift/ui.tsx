import { useDeferredValue, useEffect, useId, useMemo, useState } from 'react';
import type { ToolUIProps } from '../../components/ToolMount';
import { diffSchemas, type Change, type Compat } from './logic/diff';
import { DIALECTS, type Dialect, type Format, type Schema } from './logic/model';
import { detectFormat, FORMAT_NAME, readSchema } from './logic/read';
import { summary, toJson, toMarkdown } from './logic/report';
import { DOCS, migration, migrationText, validationQueries, type RenameChoice } from './logic/sql';
import { BASELINE, INCOMING, USAGE } from './fixtures/example';

const MAX_BYTES = 20 * 1024 * 1024;
type Side = { text: string; file?: string; format: 'auto' | Format };
const COMPAT_TEXT: Record<Compat, string> = { ok: '✓ works', check: '? check', breaks: '✕ breaks' };

function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Pasted text with two CREATE TABLE statements: the first is the baseline, the rest the incoming schema. */
function splitPaste(text: string): [string, string] {
  const m = [...text.matchAll(/\bCREATE\s+(?:\w+\s+){0,4}TABLE\b/gi)];
  return m.length >= 2 ? [text.slice(0, m[1].index), text.slice(m[1].index)] : [text, ''];
}

export default function SchemaDrift({ initialInput }: ToolUIProps) {
  const id = useId();
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  const [initBase, initInc] = splitPaste(initialInput?.text ?? '');
  const [base, setBase] = useState<Side>({ text: initBase.trim(), format: 'auto' });
  const [inc, setInc] = useState<Side>({ text: initInc.trim(), format: 'auto' });
  const [dialect, setDialect] = useState<Dialect>('postgres');
  const [mapping, setMapping] = useState<'name' | 'position'>('name');
  const [table, setTable] = useState('your_table');
  const [sql, setSql] = useState('');
  const [copied, setCopied] = useState('');

  // Files handed over from another tool: the first is the baseline, the second the incoming side.
  // shortcut: a handed-over file over 20 MB is skipped without a message; show it if people hit it.
  useEffect(() => {
    const [f1, f2] = initialInput?.files ?? [];
    void (async () => {
      for (const [f, set] of [[f1, setBase], [f2, setInc]] as const) if (f && f.size <= MAX_BYTES) set({ text: await f.text(), file: f.name, format: 'auto' });
    })();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const dBase = useDeferredValue(base);
  const dInc = useDeferredValue(inc);
  const dSql = useDeferredValue(sql);
  const read = (s: Side, name: string): { schema?: Schema; error?: string } => {
    if (!s.text.trim()) return {};
    const format = s.format === 'auto' ? detectFormat(s.text, s.file) : s.format;
    try {
      return { schema: readSchema(s.text, format, dialect, s.file ?? name) };
    } catch (e) {
      return { error: `Couldn't read it as ${FORMAT_NAME[format]}: ${(e as Error).message}.` };
    }
  };
  const a = useMemo(() => read(dBase, 'baseline'), [dBase, dialect]); // eslint-disable-line react-hooks/exhaustive-deps
  const b = useMemo(() => read(dInc, 'incoming'), [dInc, dialect]); // eslint-disable-line react-hooks/exhaustive-deps
  const diff = useMemo(() => (a.schema && b.schema ? diffSchemas(a.schema, b.schema, { mapping, sql: dSql }) : null), [a, b, mapping, dSql]);

  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
    } catch {
      setCopied('Copy failed: your browser blocked clipboard access.');
    }
  };

  const example = () => {
    setBase({ text: BASELINE, format: 'auto' });
    setInc({ text: INCOMING, format: 'auto' });
    setSql(USAGE);
    setTable('sales.orders');
    setDialect('postgres');
  };

  return (
    <div className="lm sd" data-ready={ready || undefined}>
      <div className="mm-files">
        <SideInput label="Baseline (what readers expect today)" side={base} set={setBase} error={a.error} schema={a.schema} id={`${id}-a`} />
        <SideInput label="Incoming (the changed schema, or new data)" side={inc} set={setInc} error={b.error} schema={b.schema} id={`${id}-b`} />
      </div>

      <div className="bp-form">
        <fieldset>
          <legend>How to read and match</legend>
          <label htmlFor={`${id}-dialect`}>SQL dialect (DDL types and generated SQL)</label>
          <select id={`${id}-dialect`} value={dialect} onChange={(e) => setDialect(e.target.value as Dialect)}>
            {DIALECTS.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
          <label htmlFor={`${id}-map`}>Readers match columns</label>
          <select id={`${id}-map`} value={mapping} onChange={(e) => setMapping(e.target.value as 'name' | 'position')}>
            <option value="name">By name (most tools)</option>
            <option value="position">By position (headerless CSV, INSERT without a column list)</option>
          </select>
        </fieldset>
        <fieldset>
          <legend>Generated SQL</legend>
          <label htmlFor={`${id}-table`}>Table that holds the current data</label>
          <input id={`${id}-table`} value={table} onChange={(e) => setTable(e.target.value)} spellCheck={false} />
        </fieldset>
      </div>
      <details className="lm-ddl">
        <summary>SQL that reads this table (optional: shows where changed columns are used)</summary>
        <textarea aria-label="SQL that reads this table" rows={5} spellCheck={false} value={sql} onChange={(e) => setSql(e.target.value)} />
      </details>

      <div className="lm-actions">
        <button type="button" className="btn" onClick={example}>Try an example</button>
        <button type="button" className="btn primary" disabled={!diff} onClick={() => diff && copy(toMarkdown(diff, a.schema!, b.schema!), 'Copied the report (schema names and counts, no data values).')}>Copy report as Markdown</button>
        <span role="status" className="muted">{copied}</span>
      </div>

      {diff && a.schema && b.schema && <ReportView diff={diff} base={a.schema} inc={b.schema} dialect={dialect} table={table} onCopy={copy} />}

      <p className="muted et-known">
        Reads SQL DDL (one CREATE TABLE per side), JSON Schema (local $refs), and CSV or JSON data (types inferred, values checked against the other side).
        Without data it never counts affected rows: it writes the queries that would. Not yet: Avro, Protobuf, Parquet metadata, dbt manifests.
      </p>
    </div>
  );
}

function SideInput({ label, side, set, error, schema, id }: { label: string; side: Side; set: (s: Side) => void; error?: string; schema?: Schema; id: string }) {
  const [tooBig, setTooBig] = useState('');
  const choose = async (f?: File) => {
    if (!f) return;
    setTooBig('');
    if (f.size > MAX_BYTES) return setTooBig(`${f.name} is ${Math.round(f.size / 1048576)} MB; this tool reads up to 20 MB. Use an extract.`);
    const text = await f.text();
    if (text.includes('\u0000')) return setTooBig(`${f.name} has NUL bytes: a binary file, or UTF-16 text. Save it as UTF-8 text.`);
    set({ text, file: f.name, format: 'auto' });
  };
  return (
    <div className="paste mm-drop" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void choose(e.dataTransfer.files[0]); }}>
      <label htmlFor={`${id}-text`} className="lm-label">{label}</label>
      {side.file ? (
        <p>{side.file} <button type="button" className="btn ghost" onClick={() => set({ text: '', format: 'auto' })}>Clear</button></p>
      ) : (
        <textarea id={`${id}-text`} rows={10} spellCheck={false} value={side.text} placeholder="CREATE TABLE …, a JSON Schema, or CSV/JSON data" onChange={(e) => set({ ...side, text: e.target.value })} />
      )}
      <div className="lm-actions">
        <label className="btn">Choose file<input type="file" className="sr-only" accept=".sql,.ddl,.json,.ndjson,.jsonl,.csv,.tsv,.txt" onChange={(e) => void choose(e.target.files?.[0])} /></label>
        <select id={`${id}-fmt`} aria-label={`Format of ${label.split(' (')[0].toLowerCase()}`} value={side.format} onChange={(e) => set({ ...side, format: e.target.value as Side['format'] })}>
          <option value="auto">Detect format</option>
          {(Object.keys(FORMAT_NAME) as Format[]).map((f) => <option key={f} value={f}>{FORMAT_NAME[f]}</option>)}
        </select>
      </div>
      {tooBig && <p role="alert">✕ {tooBig}</p>}
      {side.file && !side.text.trim() && <p role="alert">✕ {side.file} is empty.</p>}
      {error && <p role="alert">✕ {error}</p>}
      {schema && (
        <p className="muted">
          {FORMAT_NAME[schema.format]}: {schema.name}, {schema.fields.length} top-level field{schema.fields.length === 1 ? '' : 's'}.
          {schema.notes.map((n) => ` ${n}`)}
        </p>
      )}
    </div>
  );
}

function ReportView({ diff, base, inc, dialect, table, onCopy }: { diff: ReturnType<typeof diffSchemas>; base: Schema; inc: Schema; dialect: Dialect; table: string; onCopy: (t: string, w: string) => void }) {
  const s = summary(diff);
  const v = validationQueries(diff, table, dialect);
  const id = useId();
  const [renames, setRenames] = useState<Record<string, RenameChoice>>({});
  const [backfill, setBackfill] = useState<Record<string, string>>({});
  const [ack, setAck] = useState(false);
  const m = migration(diff, base, inc, table, dialect, { renames, backfill, allowDestructive: ack });
  const renamed = diff.changes.filter((c) => c.rename && c.what.startsWith('Removed'));
  const nn = diff.changes.filter((c) => !c.path.includes('.') && (c.what === 'Nullable → NOT NULL' || c.what === 'Added, required, no default') && dialect !== 'bigquery');
  const vText = v.queries.map((q) => `-- ${q.path}: ${q.what}\n${q.sql}`).join('\n\n');
  const mText = m.error ? '' : migrationText(m);
  const dname = DIALECTS.find((d) => d.id === dialect)!.name;
  return (
    <section aria-live="polite" aria-label="Drift report">
      <h2>{diff.changes.length ? `${diff.changes.length} change${diff.changes.length > 1 ? 's' : ''}, ${s.high} high risk` : 'No schema changes'}</h2>
      <dl className="lm-compare">
        <dt>Old readers on new data</dt><dd>{s.oldBreaks} break, {s.oldCheck} to check</dd>
        <dt>New schema on old data</dt><dd>{s.newBreaks} break, {s.newCheck} to check</dd>
        <dt>Unchanged</dt><dd>{diff.unchanged} field{diff.unchanged === 1 ? '' : 's'}</dd>
      </dl>

      <ol className="lm-findings">{diff.changes.map((c, i) => <ChangeView key={i} c={c} />)}</ol>

      {diff.dataSide && (
        <>
          <h2>{diff.dataSide === 'incoming' ? 'Incoming data against the baseline schema' : 'Baseline data against the incoming schema'}</h2>
          {diff.dataChecks.some((x) => x.count > 0) ? (
            <ul>
              {diff.dataChecks.filter((x) => x.count > 0).map((x) => (
                <li key={x.path + x.what}><strong>{x.path}</strong>: {x.count.toLocaleString('en-US')} of {x.checked.toLocaleString('en-US')} values {x.what} (confirmed; rows {x.rows.join(', ')}{x.count > x.rows.length ? ', …' : ''})</li>
              ))}
            </ul>
          ) : <p>✓ Every value fits the declared types, lengths and NOT NULLs ({diff.dataChecks.length} checks).</p>}
        </>
      )}

      <h2>Validation queries</h2>
      {v.error ? <p role="alert">✕ {v.error}</p> : v.queries.length ? (
        <>
          <p className="muted">Run these on the table that holds the current data: each counts the rows a risky change would hurt. Nothing here runs them.</p>
          <pre className="bp-pre" tabIndex={0}><code>{vText}</code></pre>
          <button type="button" className="btn" onClick={() => onCopy(vText, 'Copied the validation queries.')}>Copy queries</button>
        </>
      ) : <p className="muted">No change here needs one.</p>}
      {v.skipped.length > 0 && <ul className="muted">{v.skipped.map((x) => <li key={x.path}>{x.path}: no query ({x.why}).</li>)}</ul>}

      <h2>Migration ({dname})</h2>
      {m.error ? <p role="alert">✕ {m.error}</p> : !diff.changes.length ? <p className="muted">Nothing to migrate.</p> : (
        <>
          <p className="muted">One plan, within what {dname} documents: preflight queries, then the changes, then what can be undone. It has not been run on {dname}. Never run automatically.</p>
          {renamed.length > 0 && (
            <fieldset className="sd-plan">
              <legend>Possible renames (not confirmed: nothing is written for them until you choose)</legend>
              {renamed.map((c) => (
                <label key={c.path}>
                  <code>{c.path}</code> → <code>{c.rename!.to}</code>{' '}
                  <select value={renames[c.path] ?? ''} onChange={(e) => setRenames({ ...renames, [c.path]: e.target.value as RenameChoice })}>
                    <option value="">Not decided (no statement)</option>
                    <option value="rename">Renamed: RENAME COLUMN</option>
                    <option value="replace">Different columns: DROP the old, ADD the new</option>
                  </select>
                </label>
              ))}
            </fieldset>
          )}
          {nn.length > 0 && (
            <fieldset className="sd-plan">
              <legend>Backfill for NOT NULL (what existing NULLs become: one SQL expression, kept in this tab only)</legend>
              {nn.map((c) => (
                <label key={c.path}>
                  <code>{c.path}</code>{' '}
                  <input value={backfill[c.path] ?? ''} placeholder="e.g. 'unknown' or other_column" spellCheck={false} onChange={(e) => setBackfill({ ...backfill, [c.path]: e.target.value })} />
                </label>
              ))}
              <p className="muted small">Without one, the NOT NULL steps are written as a commented plan to finish by hand. This tool never invents a default.</p>
            </fieldset>
          )}
          {m.destructive > 0 && (
            <label className="sd-ack">
              <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />{' '}
              Include the {m.destructive} DESTRUCTIVE statement{m.destructive > 1 ? 's' : ''} (DROP COLUMN, narrowing types). I have a backup or can restore the table.
            </label>
          )}
          {(m.unresolved.length > 0 || m.needsBackfill.length > 0 || (m.destructive > 0 && !ack)) && (
            <p className="lm-finding sev-medium" role="status">
              ⚠ Not ready to run as a whole: {[m.unresolved.length && `${m.unresolved.length} possible rename${m.unresolved.length > 1 ? 's' : ''} not decided`, m.needsBackfill.length && `${m.needsBackfill.length} NOT NULL without a backfill`, m.destructive > 0 && !ack && `${m.destructive} destructive statement${m.destructive > 1 ? 's' : ''} left out`].filter(Boolean).join(', ')}. Those parts stay commented out.
            </p>
          )}
          <pre className="bp-pre" tabIndex={0}><code>{mText}</code></pre>
          <p className="lm-actions">
            <button type="button" className="btn" onClick={() => onCopy(mText, 'Copied the migration.')}>Copy migration</button>
            <a href={DOCS[dialect]} target="_blank" rel="noopener noreferrer">{dname} ALTER TABLE docs</a>
          </p>
        </>
      )}

      <h2>Download</h2>
      <p className="lm-actions">
        <button type="button" className="btn" onClick={() => download('schema-drift.md', toMarkdown(diff, base, inc), 'text/markdown')}>Report (Markdown)</button>
        <button type="button" className="btn" onClick={() => download('schema-drift.json', toJson(diff, base, inc), 'application/json')}>Diff (JSON)</button>
        {vText && <button type="button" className="btn" onClick={() => download('validation.sql', vText + '\n', 'text/plain')}>Validation SQL</button>}
        {mText && <button type="button" className="btn" onClick={() => download('migration.sql', mText + '\n', 'text/plain')}>Migration SQL</button>}
      </p>
    </section>
  );
}

function ChangeView({ c }: { c: Change }) {
  return (
    <li className={`lm-finding sev-${c.risk === 'depends' ? 'low' : c.risk}`}>
      <div className="lm-head">
        <strong>{c.path === '(table)' ? 'Table' : c.path}: {c.what}</strong>
        <span className="tag certain">{c.risk === 'depends' ? 'risk depends' : `${c.risk} risk`}</span>
        {c.status === 'unknown' && <span className="tag">compatibility unknown</span>}
      </div>
      {(c.before || c.after) && <p><code>{c.before ?? '—'}</code> → <code>{c.after ?? '—'}</code></p>}
      <dl className="lm-compare">
        <dt>Old readers on new data</dt><dd>{COMPAT_TEXT[c.oldReadsNew]}</dd>
        <dt>New schema on old data</dt><dd>{COMPAT_TEXT[c.newReadsOld]}</dd>
        {c.usedIn && <><dt>In your SQL</dt><dd>line{c.usedIn.length > 1 ? 's' : ''} {c.usedIn.join(', ')} (a name match: check each)</dd></>}
      </dl>
      <p className="muted">{c.why}</p>
    </li>
  );
}
