import { Fragment, useCallback, useEffect, useId, useRef, useState } from 'react';
import type { ToolUIProps } from '../../components/ToolMount';
import { DEFAULT_OPTIONS, type Finding, type Options, type Report } from './logic/analyze';
import { ENCODINGS } from './logic/decode';
import { DELIMITERS, DELIMITER_NAME } from './logic/dialect';
import { READERS, readerCode, type Reader } from './logic/readers';
import type { RepairOptions, Repaired } from './logic/repair';
import { remember } from '../../lib/workspace';
import { dialectLine, toJson, toMarkdown } from './logic/report';
import { RULES, type Severity } from './logic/rules';
import { NULL_TOKENS, visible } from './logic/values';
import { EXAMPLE, EXAMPLE_NAME } from './fixtures/example';

const MAX_BYTES = 50 * 1024 * 1024;
const SEVERITIES: Severity[] = ['high', 'medium', 'low', 'info'];
type Input = { name: string; bytes: ArrayBuffer };
type State = { state: 'idle' | 'busy' | 'done' | 'error'; pct?: number; error?: string };

function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const baseName = (n: string) => n.replace(/\.[^.]+$/, '') || 'data';

export default function CsvAutopsy({ initialInput }: ToolUIProps) {
  const id = useId();
  const worker = useRef<Worker | null>(null);
  const [input, setInput] = useState<Input | null>(null);
  const [paste, setPaste] = useState(initialInput?.text ?? '');
  const [options, setOptions] = useState<Options>(DEFAULT_OPTIONS);
  const [status, setStatus] = useState<State>({ state: 'idle' });
  const [report, setReport] = useState<Report | null>(null);
  const [repaired, setRepaired] = useState<Repaired | null>(null);
  const [tooBig, setTooBig] = useState('');
  const [copied, setCopied] = useState('');
  const [ready, setReady] = useState(false);
  const [seq, setSeq] = useState(0); // remounts the report view (and its repair choices) for each new report

  const startWorker = useCallback(() => {
    worker.current?.terminate();
    const w = new Worker(new URL('./autopsy.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'progress') setStatus({ state: 'busy', pct: m.p });
      else if (m.type === 'report') { setReport(m.report); setSeq((n) => n + 1); setStatus({ state: 'done' }); }
      else if (m.type === 'repaired') setRepaired(m.result);
      else if (m.type === 'error') setStatus({ state: 'error', error: m.error });
    };
    worker.current = w;
  }, []);

  useEffect(() => {
    startWorker();
    setReady(true);
    const f = initialInput?.files?.[0];
    if (f) void choose(f);
    else if (initialInput?.text) setInput({ name: 'pasted.csv', bytes: new TextEncoder().encode(initialInput.text).buffer as ArrayBuffer });
    return () => worker.current?.terminate();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!input || !worker.current) return;
    setReport(null);
    setRepaired(null);
    setStatus({ state: 'busy', pct: 0 });
    worker.current.postMessage({ type: 'analyze', bytes: input.bytes.slice(0), options });
  }, [input, options]);

  async function choose(f: File | undefined) {
    if (!f) return;
    setTooBig('');
    if (f.size > MAX_BYTES) {
      setInput(null);
      setReport(null);
      setTooBig(`${f.name} is ${Math.round(f.size / 1048576)} MB. This tool reads files up to 50 MB in the browser. Cut an extract (for example the first 200,000 lines, plus the lines a reader complained about) and check that.`);
      return;
    }
    setInput({ name: f.name, bytes: await f.arrayBuffer() });
  }

  const cancel = () => {
    startWorker();
    setStatus({ state: 'error', error: 'Stopped.' });
  };

  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
    } catch {
      setCopied('Copy failed: your browser blocked clipboard access.');
    }
  };

  const set = <K extends keyof Options>(k: K, v: Options[K]) => setOptions((o) => ({ ...o, [k]: v }));

  return (
    <div className="lm ca" data-ready={ready || undefined}>
      <div className="mm-files">
        <div className="paste mm-drop" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void choose(e.dataTransfer.files[0]); }}>
          <label htmlFor={`${id}-file`}>CSV file (CSV, TSV, PSV or TXT, up to 50 MB)</label>
          <input id={`${id}-file`} type="file" accept=".csv,.tsv,.psv,.txt,text/csv,text/plain" onChange={(e) => void choose(e.target.files?.[0])} />
          <p className="muted">{input ? `${input.name}: ${input.bytes.byteLength.toLocaleString('en-US')} bytes` : 'Drop a file here.'}</p>
        </div>
        <div>
          <label htmlFor={`${id}-paste`} className="lm-label">Or paste CSV text</label>
          <textarea id={`${id}-paste`} rows={4} spellCheck={false} value={paste} onChange={(e) => setPaste(e.target.value)} />
          <button type="button" className="btn" disabled={!paste} onClick={() => setInput({ name: 'pasted.csv', bytes: new TextEncoder().encode(paste).buffer as ArrayBuffer })}>Check pasted text</button>
        </div>
      </div>
      {tooBig && <p role="alert">✕ {tooBig}</p>}

      <div className="lm-actions">
        <button type="button" className="btn" onClick={() => { setPaste(''); setInput({ name: EXAMPLE_NAME, bytes: new TextEncoder().encode(EXAMPLE).buffer as ArrayBuffer }); }}>Try an example</button>
        <button type="button" className="btn primary" disabled={!report} onClick={() => report && copy(toMarkdown(report), 'Copied the report (positions and counts, no cell values).')}>Copy report as Markdown</button>
        <span role="status" className="muted">{copied}</span>
      </div>

      <details className="lm-ddl">
        <summary>Reading settings (detected automatically)</summary>
        <div className="bp-form">
          <fieldset>
            <legend>Format</legend>
            <label htmlFor={`${id}-delim`}>Delimiter</label>
            <select id={`${id}-delim`} value={options.delimiter} onChange={(e) => set('delimiter', e.target.value)}>
              <option value="auto">Detect</option>
              {DELIMITERS.map((d) => <option key={d} value={d}>{DELIMITER_NAME[d]}</option>)}
            </select>
            <label htmlFor={`${id}-header`}>Header row</label>
            <select id={`${id}-header`} value={options.header} onChange={(e) => set('header', e.target.value as Options['header'])}>
              <option value="auto">Detect</option><option value="yes">Yes</option><option value="no">No</option>
            </select>
            <label htmlFor={`${id}-enc`}>Encoding</label>
            <select id={`${id}-enc`} value={options.encoding} onChange={(e) => set('encoding', e.target.value as Options['encoding'])}>
              <option value="auto">Detect</option>
              {ENCODINGS.map((x) => <option key={x} value={x}>{x.toUpperCase()}</option>)}
            </select>
          </fieldset>
          <fieldset>
            <legend>Quoting</legend>
            <label htmlFor={`${id}-quote`}>Quote character</label>
            <select id={`${id}-quote`} value={options.quote} onChange={(e) => set('quote', e.target.value as Options['quote'])}>
              <option value={'"'}>" (double quote)</option><option value="'">' (single quote)</option>
            </select>
            <label htmlFor={`${id}-esc`}>Quotes inside quoted values are written as</label>
            <select id={`${id}-esc`} value={options.escape} onChange={(e) => set('escape', e.target.value as Options['escape'])}>
              <option value={'"'}>Doubled ("") — standard CSV</option><option value="\\">Backslash (\")</option>
            </select>
          </fieldset>
        </div>
      </details>

      {status.state === 'busy' && (
        <p role="status">
          Reading… {Math.round((status.pct ?? 0) * 100)}% <button type="button" className="btn" onClick={cancel}>Cancel</button>
        </p>
      )}
      {status.state === 'error' && <p role="alert">✕ {status.error}</p>}

      {report && input && (
        <ReportView
          key={seq}
          r={report}
          fileName={input.name}
          onCopy={copy}
          repaired={repaired}
          onRepair={(o) => { setRepaired(null); worker.current?.postMessage({ type: 'repair', options: o }); }}
        />
      )}

      <details className="et-known">
        <summary>The {RULES.length} checks</summary>
        <ul>{RULES.map((r) => <li key={r.id}>{r.id} {r.title}</li>)}</ul>
        <p className="muted">
          Limits: files up to 50 MB; encodings UTF-8, UTF-16 and Windows-1252 (others are read as Windows-1252 and flagged);
          one quote character and one delimiter per file. Findings marked "suspected" need your check; "confirmed" means the file proves it.
        </p>
      </details>
    </div>
  );
}

function ReportView({ r, fileName, onCopy, repaired, onRepair }: {
  r: Report; fileName: string; onCopy: (text: string, what: string) => void; repaired: Repaired | null; onRepair: (o: RepairOptions) => void;
}) {
  const [shown, setShown] = useState<Set<Severity>>(new Set(SEVERITIES));
  const [reader, setReader] = useState<Reader>('pandas');
  const count = (s: Severity) => r.findings.filter((f) => f.severity === s).length;
  const visibleFindings = r.findings.filter((f) => shown.has(f.severity));
  const code = readerCode(r, reader, fileName);
  const base = baseName(fileName);

  return (
    <section aria-live="polite" aria-label="Autopsy">
      <h2>File overview</h2>
      <dl className="lm-compare">
        <dt>Format</dt><dd>{dialectLine(r)}</dd>
        <dt>Records</dt><dd>{r.records.toLocaleString('en-US')} data records{r.header ? ' plus the header' : ''}, {r.columns} columns, {r.lines.toLocaleString('en-US')} lines</dd>
        <dt>Line endings</dt><dd>CRLF {r.endings.crlf.toLocaleString('en-US')} · LF {r.endings.lf.toLocaleString('en-US')} · CR {r.endings.cr.toLocaleString('en-US')}{r.finalNewline ? '' : ' · no line break at the end (fine on its own)'}</dd>
        {r.header && <><dt>Columns</dt><dd>{r.header.map((h, j) => <Fragment key={j}>{j > 0 && ', '}<code>{visible(h) || '(empty)'}</code></Fragment>)}</dd></>}
        {r.encodingNote && <><dt>Encoding</dt><dd>{r.encodingNote}</dd></>}
      </dl>
      {r.bytes === 0 && <p role="status">The file is empty.</p>}
      {r.bytes > 0 && r.records === 0 && <p>Only a header row: no data records.</p>}

      <h2>{r.findings.length ? `${r.findings.length} finding${r.findings.length > 1 ? 's' : ''}` : 'No problems found by the 20 checks'}</h2>
      {r.findings.length > 0 && (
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
      <ol className="lm-findings">{visibleFindings.map((f) => <FindingView key={f.rule} f={f} />)}</ol>

      <h2>Reader code for this file</h2>
      <div className="mm-mode" role="group" aria-label="Reader">
        {READERS.map((x) => <button key={x.id} type="button" className="btn" aria-pressed={reader === x.id} onClick={() => setReader(x.id)}>{x.name}</button>)}
      </div>
      <pre className="bp-pre" tabIndex={0}><code>{code}</code></pre>
      <p className="lm-actions">
        <button type="button" className="btn" onClick={() => onCopy(code, `Copied the ${READERS.find((x) => x.id === reader)!.name} code.`)}>Copy code</button>
        <a href={READERS.find((x) => x.id === reader)!.docs} target="_blank" rel="noopener noreferrer">Options in the docs</a>
      </p>

      <RepairView r={r} repaired={repaired} onRepair={onRepair} base={base} />

      <h2>Download</h2>
      <p className="lm-actions">
        <button type="button" className="btn" onClick={() => download(`${base}.autopsy.md`, toMarkdown(r), 'text/markdown')}>Report (Markdown)</button>
        <button type="button" className="btn" onClick={() => download(`${base}.findings.json`, toJson(r), 'application/json')}>Findings (JSON)</button>
        <span className="muted">Both hold positions, counts and column names, never cell values.</span>
      </p>
    </section>
  );
}

function FindingView({ f }: { f: Finding }) {
  return (
    <li className={`lm-finding sev-${f.severity}`}>
      <div className="lm-head">
        <strong>{f.title}</strong>
        <span className="tag">{f.rule}</span>
        <span className="tag certain">{f.severity}</span>
        {f.status !== 'info' && <span className="tag">{f.status}</span>}
      </div>
      <p>{f.detail}</p>
      <p className="muted">{f.why}</p>
      <p><strong>Fix:</strong> {f.fix}</p>
      {f.evidence.length > 0 && (
        <details>
          <summary>Where ({f.evidence.length >= f.count ? f.evidence.length : `first ${f.evidence.length} of ${f.count.toLocaleString('en-US')}`})</summary>
          <ul className="ca-evidence">
            {f.evidence.map((e, i) => (
              <li key={i}>
                <p>
                  {e.line === e.endLine ? `Line ${e.line}` : `Lines ${e.line}–${e.endLine}`} · byte {e.byte.toLocaleString('en-US')}
                  {e.record > 0 && ` · record ${e.record.toLocaleString('en-US')}`}
                  {e.column && ` · column ${e.column}`}
                  {e.expected !== undefined && ` · ${e.actual} fields, expected ${e.expected}`}
                  {e.note && <> · <span className="mm-val">{e.note}</span></>}
                </p>
                <pre tabIndex={0}>{visible(e.raw)}</pre>
              </li>
            ))}
          </ul>
        </details>
      )}
    </li>
  );
}

function RepairView({ r, repaired, onRepair, base }: { r: Report; repaired: Repaired | null; onRepair: (o: RepairOptions) => void; base: string }) {
  const has = (id: string) => r.findings.find((f) => f.rule === id);
  const ws = has('CSV-013');
  const nulls = has('CSV-014');
  const colIndex = (name: string) => (r.header ?? []).indexOf(name);
  const colsOf = (f?: Finding) => [...new Set((f?.evidence ?? []).map((e) => e.column!).filter((c) => colIndex(c) >= 0))];
  const [o, setO] = useState<RepairOptions>({
    lineEnding: r.endings.crlf > r.endings.lf ? 'crlf' : 'lf', trim: [], nullColumns: [], nullTokens: r.facts.nullTokens.filter((t) => NULL_TOKENS.has(t)),
    uniqueHeaders: !!(has('CSV-008') || has('CSV-009')), invisible: false, repeatedHeaders: !!has('CSV-015'),
  });
  const toggle = (k: 'trim' | 'nullColumns', j: number, on: boolean) => setO((x) => ({ ...x, [k]: on ? [...x[k], j] : x[k].filter((y) => y !== j) }));

  return (
    <>
      <h2>Repair (only what you choose)</h2>
      <p className="muted">
        Writes a new UTF-8 file with standard quoting. Records with the wrong number of fields or broken quotes go to a quarantine file with the reason; nothing is dropped silently.
        Dates and ambiguous values are never rewritten.
      </p>
      <div className="bp-form">
        <fieldset>
          <legend>Whole file</legend>
          <label htmlFor="ca-eol">Line endings</label>
          <select id="ca-eol" value={o.lineEnding} onChange={(e) => setO({ ...o, lineEnding: e.target.value as RepairOptions['lineEnding'] })}>
            <option value="lf">LF (Linux, macOS)</option><option value="crlf">CRLF (Windows)</option>
          </select>
          {(has('CSV-008') || has('CSV-009')) && <label className="bp-check"><input type="checkbox" checked={o.uniqueHeaders} onChange={(e) => setO({ ...o, uniqueHeaders: e.target.checked })} /> Make column names unique</label>}
          {has('CSV-010') && <label className="bp-check"><input type="checkbox" checked={o.invisible} onChange={(e) => setO({ ...o, invisible: e.target.checked })} /> Remove invisible characters</label>}
          {has('CSV-015') && <label className="bp-check"><input type="checkbox" checked={o.repeatedHeaders} onChange={(e) => setO({ ...o, repeatedHeaders: e.target.checked })} /> Quarantine repeated header rows</label>}
        </fieldset>
        {ws && (
          <fieldset>
            <legend>Trim spaces in</legend>
            {colsOf(ws).map((c) => <label key={c} className="bp-check"><input type="checkbox" checked={o.trim.includes(colIndex(c))} onChange={(e) => toggle('trim', colIndex(c), e.target.checked)} /> {c}</label>)}
          </fieldset>
        )}
        {nulls && o.nullTokens.length > 0 && (
          <fieldset>
            <legend>Make {o.nullTokens.join(', ')} empty in</legend>
            {colsOf(nulls).map((c) => <label key={c} className="bp-check"><input type="checkbox" checked={o.nullColumns.includes(colIndex(c))} onChange={(e) => toggle('nullColumns', colIndex(c), e.target.checked)} /> {c}</label>)}
          </fieldset>
        )}
      </div>
      <p><button type="button" className="btn primary" onClick={() => onRepair(o)}>Preview repair</button></p>
      {repaired && (
        <div aria-live="polite">
          <h3>Changes</h3>
          <ul>{repaired.changes.length ? repaired.changes.map((c) => <li key={c.what}>{c.what}: {c.count.toLocaleString('en-US')}</li>) : <li>None: the output equals the input, re-quoted.</li>}</ul>
          <p>{repaired.kept.toLocaleString('en-US')} records kept, {repaired.quarantined.toLocaleString('en-US')} quarantined.</p>
          <div className="mm-scroll">
            <table className="bp-table">
              <caption className="muted">First rows of the repaired file</caption>
              <tbody>{repaired.preview.map((row, i) => <tr key={i}>{row.map((v, j) => <td key={j}><span className="mm-val">{visible(v)}</span></td>)}</tr>)}</tbody>
            </table>
          </div>
          <p className="lm-actions">
            <button type="button" className="btn" onClick={() => download(`${base}.repaired.csv`, repaired.csv, 'text/csv')}>Repaired CSV</button>
            <button type="button" className="btn" onClick={() => remember([new File([repaired.csv], `${base}.repaired.csv`, { type: 'text/csv' })], 'csv-autopsy', `repaired (${repaired.changes.map((c) => c.what).join(', ') || 'unchanged'})`)}>Keep for other tools</button>
            {repaired.quarantined > 0 && <button type="button" className="btn" onClick={() => download(`${base}.quarantine.csv`, repaired.quarantine, 'text/csv')}>Quarantine CSV</button>}
          </p>
        </div>
      )}
    </>
  );
}
