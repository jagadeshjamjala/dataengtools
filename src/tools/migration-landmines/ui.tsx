import { useDeferredValue, useEffect, useId, useMemo, useState } from 'react';
import type { ToolUIProps } from '../../components/ToolMount';
import { sqlDialect } from '../../lib/detect';
import { analyze, noFindingsMessage, severityLabel, sourceName, toMarkdown, where, type Finding } from './logic/analyze';
import { examples } from './fixtures/examples';
import type { Source } from './rules/types';

const ICON = { 'wrong-numbers': '▲', 'wrong-rows': '■', subtle: '●' } as const;

export default function MigrationLandmines({ initialInput }: ToolUIProps) {
  const id = useId();
  const [source, setSource] = useState<Source>(() => sqlDialect(initialInput?.text ?? '') ?? 'teradata');
  const [sql, setSql] = useState(initialInput?.text ?? '');
  const [ddl, setDdl] = useState('');
  const [copied, setCopied] = useState('');
  const [ready, setReady] = useState(false); // set after hydration; tests wait for data-ready
  useEffect(() => setReady(true), []);
  const dSql = useDeferredValue(sql);
  const dDdl = useDeferredValue(ddl);
  const report = useMemo(() => (dSql.trim() ? analyze(source, dSql, dDdl) : null), [source, dSql, dDdl]);
  const flagged = useMemo(() => new Set(report?.findings.filter((f) => f.input === 'sql' && !f.grouped).map((f) => f.line)), [report]);
  const certain = report?.findings.filter((f) => f.confidence === 'certain').length ?? 0;

  const copy = async () => {
    if (!report) return;
    try {
      await navigator.clipboard.writeText(toMarkdown(source, report));
      setCopied('Copied as Markdown.');
    } catch {
      setCopied('Copy failed: your browser blocked clipboard access.');
    }
  };
  const goToLine = (f: Finding) => {
    const el = document.getElementById(`${id}-L${f.line}`);
    el?.scrollIntoView({ block: 'center' });
    el?.focus();
  };

  return (
    <div className="lm" data-ready={ready || undefined}>
      <fieldset className="lm-source">
        <legend>Source dialect (target: Snowflake)</legend>
        {(['teradata', 'sqlserver'] as const).map((s) => (
          <label key={s}>
            <input type="radio" name={`${id}-src`} checked={source === s} onChange={() => setSource(s)} /> {sourceName(s)}
          </label>
        ))}
      </fieldset>

      <label htmlFor={`${id}-sql`} className="lm-label">SQL</label>
      <textarea id={`${id}-sql`} rows={12} spellCheck={false} value={sql} onChange={(e) => setSql(e.target.value)} />

      <details className="lm-ddl" open={ddl !== ''}>
        <summary>CREATE TABLE DDL (optional): column types turn "check" into "certain"</summary>
        <textarea aria-label="CREATE TABLE DDL" rows={8} spellCheck={false} value={ddl} onChange={(e) => setDdl(e.target.value)} />
      </details>

      <div className="lm-actions">
        <button type="button" className="btn" onClick={() => { setSql(examples[source].sql); setDdl(examples[source].ddl); }}>
          Try an example
        </button>
        <button type="button" className="btn primary" onClick={copy} disabled={!report}>
          Copy as Markdown
        </button>
        <span role="status" className="muted">{copied}</span>
      </div>

      <p className="lm-scope muted">
        Finds SQL that runs fine on Snowflake and returns a different answer. It isn't a converter: syntax that fails loudly is out of scope.
      </p>

      <section aria-live="polite" aria-label="Findings">
        {report && (
          <>
            <h2>
              {report.findings.length
                ? `${report.findings.length} finding${report.findings.length > 1 ? 's' : ''}: ${certain} certain, ${report.findings.length - certain} to check`
                : 'No findings'}
            </h2>
            {!report.findings.length && <p>{noFindingsMessage(report)}</p>}
            {report.errors.map((e) => <p key={e} className="muted">{e}</p>)}
            <ol className="lm-findings">
              {report.findings.map((f, i) => <FindingCard key={i} f={f} source={source} onLine={() => goToLine(f)} />)}
            </ol>
          </>
        )}
      </section>

      {report && flagged.size > 0 && (
        <section aria-label="SQL with flagged lines">
          <h2>Your SQL</h2>
          <ol className="lm-code">
            {dSql.split('\n').map((text, i) => {
              const n = i + 1;
              const hit = flagged.has(n);
              return (
                <li key={n} id={`${id}-L${n}`} tabIndex={-1} className={hit ? 'hit' : undefined}>
                  <span className="ln" aria-hidden="true">{hit ? '◆' : ''}{n}</span>
                  <code>{text || ' '}</code>
                  {hit && <span className="sr-only"> (flagged)</span>}
                </li>
              );
            })}
          </ol>
        </section>
      )}
    </div>
  );
}

function FindingCard({ f, source, onLine }: { f: Finding; source: Source; onLine: () => void }) {
  const r = f.rule;
  return (
    <li className={`lm-finding sev-${r.severity}${f.grouped ? ' grouped' : ''}`}>
      <div className="lm-head">
        {f.input === 'sql' && !f.grouped ? (
          <button type="button" className="linkish" onClick={onLine}>{where(f)}</button>
        ) : (
          <span>{where(f)}</span>
        )}
        <strong>{r.id} {r.title}</strong>
        <span className="tag sev">{ICON[r.severity]} {severityLabel[r.severity]}</span>
        <span className={`tag ${f.confidence}`}>{f.confidence === 'certain' ? '✓ Certain' : '? Check this'}</span>
      </div>
      <p>{f.why}</p>
      <dl className="lm-compare">
        <dt>{sourceName(source)}</dt><dd>{r.sourceBehavior}</dd>
        <dt>Snowflake</dt><dd>{r.targetBehavior}</dd>
        <dt>Fix</dt><dd>{r.fix}</dd>
      </dl>
      <details>
        <summary>Example and docs</summary>
        <pre><code>{r.example.sql}</code></pre>
        <table>
          <thead><tr><th scope="col">{sourceName(source)}</th><th scope="col">Snowflake</th></tr></thead>
          <tbody><tr><td><code>{r.example.source}</code></td><td><code>{r.example.target}</code></td></tr></tbody>
        </table>
        <p>
          Evidence:{' '}
          {r.docs.map((d, i) => (
            <span key={d}>{i > 0 && ' · '}<a href={d} target="_blank" rel="noopener noreferrer">{new URL(d).hostname}</a></span>
          ))}
        </p>
      </details>
    </li>
  );
}
