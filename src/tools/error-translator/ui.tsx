import { Fragment, useDeferredValue, useEffect, useId, useMemo, useState } from 'react';
import type { ToolUIProps } from '../../components/ToolMount';
import { catalog } from './catalog';
import { SYSTEM_NAME, type System } from './catalog/types';
import { toMarkdown, translate, type Match } from './logic/translate';

const EXAMPLE = `[2026-01-05, 02:10:30 UTC] {taskinstance.py:2905} ERROR - Task failed with exception
Traceback (most recent call last):
  File "/opt/airflow/dags/orders_daily.py", line 41, in load_orders
    cur.execute(INSERT_SQL, rows)
psycopg2.errors.UniqueViolation: duplicate key value violates unique constraint "orders_pkey"
DETAIL:  Key (order_id)=(1001) already exists.
[2026-01-05, 02:10:31 UTC] {local_task_job_runner.py:234} INFO - Task exited with return code 1`;

const bySystem = (Object.keys(SYSTEM_NAME) as System[]).map((s) => [s, catalog.filter((e) => e.system === s)] as const);

export default function ErrorTranslator({ initialInput }: ToolUIProps) {
  const id = useId();
  const [text, setText] = useState(initialInput?.text ?? '');
  const [copied, setCopied] = useState('');
  const [ready, setReady] = useState(false); // set after hydration; tests wait for data-ready
  useEffect(() => setReady(true), []);
  const deferred = useDeferredValue(text);
  const result = useMemo(() => (deferred.trim() ? translate(deferred) : null), [deferred]);

  const copy = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(toMarkdown(result));
      setCopied('Copied as Markdown (the explanation only, not your log).');
    } catch {
      setCopied('Copy failed: your browser blocked clipboard access.');
    }
  };

  return (
    <div className="lm" data-ready={ready || undefined}>
      <label htmlFor={`${id}-log`} className="lm-label">Error message or log</label>
      <textarea id={`${id}-log`} rows={10} spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} />

      <div className="lm-actions">
        <button type="button" className="btn" onClick={() => setText(EXAMPLE)}>Try an example</button>
        <button type="button" className="btn primary" onClick={copy} disabled={!result}>Copy as Markdown</button>
        <span role="status" className="muted">{copied}</span>
      </div>

      <p className="lm-scope muted">
        Matches your text against {catalog.length} known errors from Airflow, dbt, Spark, Snowflake, PostgreSQL and Python. No AI: if an error isn't in the catalog, it says so.
      </p>

      <section aria-live="polite" aria-label="Explanation">
        {result && (
          <>
            <h2>{result.matches.length ? `Recognized ${result.matches.length} error${result.matches.length > 1 ? 's' : ''}` : 'Not recognized'}</h2>
            {result.hints && <NotRecognized hints={result.hints} onlyWrappers={result.matches.length > 0} />}
            <ol className="lm-findings">{result.matches.map((m) => <Explanation key={m.entry.id} m={m} />)}</ol>
          </>
        )}
      </section>

      <details className="et-known">
        <summary>The {catalog.length} errors it knows</summary>
        {bySystem.map(([s, entries]) => (
          <div key={s}>
            <h3>{SYSTEM_NAME[s]}</h3>
            <ul>{entries.map((e) => <li key={e.id}>{e.title}</li>)}</ul>
          </div>
        ))}
      </details>
    </div>
  );
}

function Explanation({ m }: { m: Match }) {
  const e = m.entry;
  return (
    <li className={`lm-finding${e.generic ? ' grouped' : ''}`}>
      <div className="lm-head">
        <strong>{e.title}</strong>
        <span className="tag">{SYSTEM_NAME[e.system]}</span>
        {e.generic && <span className="tag">reports another error</span>}
      </div>
      <p className="muted">Matched: <code>{m.line}</code></p>
      {m.details.length > 0 && (
        <dl className="lm-compare">{m.details.map(([k, v]) => <Fragment key={k}><dt>{k}</dt><dd><code>{v}</code></dd></Fragment>)}</dl>
      )}
      <p>{e.meaning}</p>
      <h3>Likely causes, and what would confirm each</h3>
      <ul>{e.causes.map((c) => <li key={c.cause}>{c.cause} <em>Confirm:</em> {c.confirm}</li>)}</ul>
      <h3>Steps</h3>
      <ol>{e.steps.map((s) => <li key={s}>{s}</li>)}</ol>
      <h3>Example fix</h3>
      <pre tabIndex={0}><code>{e.fix}</code></pre>
      <p><a href={e.docs} target="_blank" rel="noopener noreferrer">Docs: {new URL(e.docs).hostname}</a></p>
    </li>
  );
}

function NotRecognized({ hints, onlyWrappers }: { hints: NonNullable<ReturnType<typeof translate>['hints']>; onlyWrappers: boolean }) {
  return (
    <div className="bp-note">
      <p>
        <strong>{onlyWrappers ? 'Only a wrapper line was recognized.' : "This error isn't in the catalog."}</strong>{' '}
        It won't guess. What would help:
      </p>
      <ul>
        {hints.systems.length > 0 && <li>It looks like output from {hints.systems.map((s) => SYSTEM_NAME[s]).join(', ')}.</li>}
        {hints.errorLine && <li>The line to search for in that tool's docs: <code>{hints.errorLine}</code></li>}
        <li>Paste the first error in the log, not the last "failed" line: the first one is usually the cause.</li>
        <li>Include the error code if there is one (a SQLSTATE such as 23505, a Snowflake error number, a Spark [ERROR_CLASS]).</li>
        <li>Search the vendor docs for the message with your own table and column names removed.</li>
      </ul>
    </div>
  );
}
