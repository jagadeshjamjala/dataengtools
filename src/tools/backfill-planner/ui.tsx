import { useEffect, useId, useMemo, useState } from 'react';
import type { ToolUIProps } from '../../components/ToolMount';
import { formatWall } from './logic/zone';
import { checklist, fmtDuration, plan, type ChunkSize, type Inputs, type Output } from './logic/plan';
import { fromPaste } from './logic/fromPaste';

const EXAMPLE: Partial<Inputs> = {
  start: '2026-01-01', end: '2026-04-01', chunk: 'week', minutesPerChunk: 20, parallel: 3,
  table: 'analytics.orders', dateColumn: 'order_date', job: 'orders_daily', output: 'airflow3',
};
const DEFAULTS: Inputs = { ...(EXAMPLE as Inputs), timeZone: 'UTC' };

const OUTPUTS: [Output, string][] = [['airflow2', 'Airflow 2'], ['airflow3', 'Airflow 3'], ['dbt', 'dbt microbatch'], ['sql', 'Plain SQL']];
const CHUNKS: [ChunkSize, string][] = [['day', '1 day'], ['week', '7 days'], ['month', '1 month']];

// Browser-only: Node and the browser can ship different zone lists, which would break hydration.
const browserZones = () => {
  try {
    return (Intl as unknown as { supportedValuesOf(k: string): string[] }).supportedValuesOf('timeZone');
  } catch {
    return ['UTC'];
  }
};

export default function BackfillPlanner({ initialInput }: ToolUIProps) {
  const id = useId();
  const [v, setV] = useState<Inputs>(() => ({ ...DEFAULTS, ...fromPaste(initialInput?.text ?? '') }));
  const [runDate, setRunDate] = useState('');
  const [runTime, setRunTime] = useState('09:00');
  const [useBlackout, setUseBlackout] = useState(false);
  const [bFrom, setBFrom] = useState('08:00');
  const [bTo, setBTo] = useState('18:00');
  const [copied, setCopied] = useState('');
  const [zones, setZones] = useState<string[]>(['UTC']);
  const [ready, setReady] = useState(false); // set after hydration; tests wait for data-ready

  // Browser time zone and today's date only after hydration, so server and client HTML match.
  useEffect(() => {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    setZones(browserZones());
    setReady(true);
    setV((x) => ({ ...x, timeZone: tz || 'UTC' }));
    setRunDate(formatWall(Date.now(), tz || 'UTC').slice(0, 10));
  }, []);

  const set = <K extends keyof Inputs>(k: K, val: Inputs[K]) => setV((x) => ({ ...x, [k]: val }));
  const result = useMemo(
    () => plan({ ...v, runFrom: runDate ? { date: runDate, time: runTime } : undefined, blackout: useBlackout ? { from: bFrom, to: bTo } : undefined }),
    [v, runDate, runTime, useBlackout, bFrom, bTo],
  );
  const p = result.ok ? result.plan : null;

  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(`Copied ${what}.`);
    } catch {
      setCopied('Copy failed: your browser blocked clipboard access.');
    }
  };
  const f = (name: string) => `${id}-${name}`;

  return (
    <div className="bp" data-ready={ready || undefined}>
      <form className="bp-form" onSubmit={(e) => e.preventDefault()}>
        <fieldset>
          <legend>Range</legend>
          <label htmlFor={f('s')}>Start date (included)</label>
          <input id={f('s')} type="date" value={v.start} onChange={(e) => set('start', e.target.value)} />
          <label htmlFor={f('e')}>End date (exclusive: not included)</label>
          <input id={f('e')} type="date" value={v.end} onChange={(e) => set('end', e.target.value)} />
          <label htmlFor={f('c')}>Chunk size</label>
          <select id={f('c')} value={v.chunk} onChange={(e) => set('chunk', e.target.value as ChunkSize)}>
            {CHUNKS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          <label htmlFor={f('m')}>Minutes per chunk</label>
          <input id={f('m')} type="number" min={1} value={v.minutesPerChunk} onChange={(e) => set('minutesPerChunk', e.target.valueAsNumber)} />
          <label htmlFor={f('p')}>Chunks in parallel</label>
          <input id={f('p')} type="number" min={1} step={1} value={v.parallel} onChange={(e) => set('parallel', e.target.valueAsNumber)} />
        </fieldset>

        <fieldset>
          <legend>Target</legend>
          <label htmlFor={f('t')}>Target table</label>
          <input id={f('t')} value={v.table} spellCheck={false} onChange={(e) => set('table', e.target.value)} />
          <label htmlFor={f('d')}>Date column</label>
          <input id={f('d')} value={v.dateColumn} spellCheck={false} onChange={(e) => set('dateColumn', e.target.value)} />
          <label htmlFor={f('o')}>Output</label>
          <select id={f('o')} value={v.output} onChange={(e) => set('output', e.target.value as Output)}>
            {OUTPUTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          {v.output !== 'sql' && (
            <>
              <label htmlFor={f('j')}>{v.output === 'dbt' ? 'dbt model' : 'DAG id'}</label>
              <input id={f('j')} value={v.job} spellCheck={false} onChange={(e) => set('job', e.target.value)} />
            </>
          )}
        </fieldset>

        <fieldset>
          <legend>Schedule</legend>
          <label htmlFor={f('rd')}>Start running on</label>
          <input id={f('rd')} type="date" value={runDate} onChange={(e) => setRunDate(e.target.value)} />
          <label htmlFor={f('rt')}>at</label>
          <input id={f('rt')} type="time" value={runTime} onChange={(e) => setRunTime(e.target.value)} />
          <label htmlFor={f('tz')}>Time zone</label>
          <select id={f('tz')} value={v.timeZone} onChange={(e) => set('timeZone', e.target.value)}>
            {(zones.includes(v.timeZone) ? zones : [v.timeZone, ...zones]).map((z) => <option key={z}>{z}</option>)}
          </select>
          <label className="bp-check">
            <input type="checkbox" checked={useBlackout} onChange={(e) => setUseBlackout(e.target.checked)} /> Don't run between
          </label>
          {useBlackout && (
            <span className="bp-pair">
              <input aria-label="Blackout from" type="time" value={bFrom} onChange={(e) => setBFrom(e.target.value)} />
              <span>and</span>
              <input aria-label="Blackout to" type="time" value={bTo} onChange={(e) => setBTo(e.target.value)} />
            </span>
          )}
        </fieldset>
      </form>

      <div className="lm-actions">
        <button type="button" className="btn" onClick={() => { setV((x) => ({ ...x, ...EXAMPLE })); setUseBlackout(false); }}>Try an example</button>
        <button type="button" className="btn primary" disabled={!p} onClick={() => p && copy(v.output === 'sql' ? p.sql.join('\n\n') : p.commands.join('\n'), 'commands')}>
          Copy commands
        </button>
        {p && v.output !== 'sql' && <button type="button" className="btn" onClick={() => copy(p.sql.join('\n\n'), 'SQL')}>Copy SQL</button>}
        <span role="status" className="muted">{copied}</span>
      </div>

      <section aria-live="polite" aria-label="Plan">
        {!result.ok && (
          <div role="alert" className="bp-errors">
            {result.errors.map((e) => <p key={e}>✕ {e}</p>)}
          </div>
        )}
        {p && (
          <>
            <h2>
              {p.chunks.length} chunk{p.chunks.length > 1 ? 's' : ''}, about {fmtDuration(p.estimateMinutes)} <span className="muted">(estimate)</span>
            </h2>
            <p>
              {p.waves} round{p.waves > 1 ? 's' : ''} of up to {v.parallel} chunk{v.parallel > 1 ? 's' : ''} × {v.minutesPerChunk} min.
              {p.finishMs !== null && <> Finishes around <strong>{formatWall(p.finishMs, v.timeZone)}</strong> ({v.timeZone}).</>}
            </p>
            {p.warnings.length > 0 && (
              <ul className="bp-warn">{p.warnings.map((w) => <li key={w}><strong>⚠ Warning:</strong> {w}</li>)}</ul>
            )}
            {p.notes.map((n) => <p key={n} className="bp-note"><strong>Note:</strong> {n}</p>)}

            <h2>{v.output === 'sql' ? 'Rerun-safe SQL per chunk' : 'Commands'}</h2>
            <pre className="bp-pre" tabIndex={0}><code>{v.output === 'sql' ? p.sql.join('\n\n') : p.commands.join('\n')}</code></pre>

            {v.output !== 'sql' && (
              <details>
                <summary>Rerun-safe SQL per chunk</summary>
                <p className="muted">Delete the chunk's range, then insert it, in one transaction. Adjust the transaction syntax for your warehouse.</p>
                <pre className="bp-pre" tabIndex={0}><code>{p.sql.join('\n\n')}</code></pre>
              </details>
            )}

            <details>
              <summary>All {p.chunks.length} chunks</summary>
              <table className="bp-table">
                <thead><tr><th scope="col">#</th><th scope="col">Start</th><th scope="col">End (exclusive)</th><th scope="col">Days</th></tr></thead>
                <tbody>
                  {p.chunks.map((c, i) => (
                    <tr key={c.start}><td>{i + 1}</td><td>{c.start}</td><td>{c.end}</td><td>{c.days}{c.partial ? ' (partial)' : ''}</td></tr>
                  ))}
                </tbody>
              </table>
            </details>

            <h2>Before and after</h2>
            <ul className="bp-checklist">
              {checklist.map((c) => <li key={c}><label><input type="checkbox" /> {c}</label></li>)}
            </ul>
          </>
        )}
      </section>
    </div>
  );
}
