import { useEffect, useId, useMemo, useState, type KeyboardEvent } from 'react';
import type { ToolUIProps } from '../../components/ToolMount';
import { toolById, toolUrl } from '../../registry';
import { blankIncident, PROBLEM_NAME, PROBLEMS, SEVERITIES, STATUS_NAME, STATUSES, type Incident, type Problem, type Severity, type Status } from './logic/incident';
import { AUDIENCE_NAME, AUDIENCES, CHANNEL_NAME, CHANNELS, render, type Audience, type Channel } from './logic/render';
import { hints } from './logic/checks';
import { postmortem } from './logic/postmortem';
import { fromFile, MAX_FILE, toFile } from './logic/file';
import { EXAMPLE } from './fixtures';

const BASE = import.meta.env.BASE_URL;

function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Browser-only: Node and the browser can ship different zone lists, which would break hydration.
const browserZones = () => {
  try { return (Intl as unknown as { supportedValuesOf(k: string): string[] }).supportedValuesOf('timeZone'); } catch { return ['UTC']; }
};
const nowWall = (tz: string) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(Date.now()).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
};

export default function IncidentUpdate(_: ToolUIProps) {
  const id = useId();
  const f = (k: string) => `${id}-${k}`;
  const [x, setX] = useState<Incident>(() => blankIncident('UTC'));
  const [zones, setZones] = useState<string[]>(['UTC']);
  const [audience, setAudience] = useState<Audience>('business');
  const [channel, setChannel] = useState<Channel>('slack');
  const [pm, setPm] = useState('');
  const [note, setNote] = useState('');
  const [entry, setEntry] = useState({ at: '', text: '' });
  const [ready, setReady] = useState(false); // set after hydration; tests wait for data-ready
  useEffect(() => {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    setZones(browserZones());
    setX((v) => ({ ...v, timeZone: tz }));
    setReady(true);
  }, []);

  const set = <K extends keyof Incident>(k: K, v: Incident[K]) => setX((o) => ({ ...o, [k]: v }));
  const out = useMemo(() => render(x, audience, channel), [x, audience, channel]);
  const tips = useMemo(() => hints(x, audience), [x, audience]);
  const resolved = x.status === 'resolved';

  const copy = async (text: string, what: string) => {
    try { await navigator.clipboard.writeText(text); setNote(`Copied the ${what}.`); } catch { setNote('Copy failed: your browser blocked clipboard access.'); }
  };
  const open = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_FILE) return setNote('✕ This file is larger than 1 MB: not an incident saved here.');
    const r = fromFile(await file.text());
    if ('error' in r) return setNote(`✕ ${r.error}`);
    setX(r);
    setPm('');
    setNote(`Opened ${file.name}.`);
  };
  const outText = 'blocked' in out ? '' : out.subject ? `Subject: ${out.subject}\n\n${out.body}` : out.body;

  return (
    <div className="lm iu" data-ready={ready || undefined}>
      <p className="dk-note">Don't paste customer data here: names, emails, account numbers. This page keeps everything in this tab only, but an update gets forwarded. <a href={toolUrl(toolById('data-masking')!, BASE)!}>Data Masking Studio</a> masks data before you share it.</p>
      <div className="lm-actions">
        <button type="button" className="btn" onClick={() => { setX({ ...EXAMPLE }); setPm(''); setNote(''); }}>Try an example</button>
        <button type="button" className="btn" onClick={() => download(`incident-${x.timeline.length ? 'update' : 'draft'}.json`, toFile(x), 'application/json')}>Download incident (.json)</button>
        <label className="btn" data-no-workspace>Open incident (.json)<input type="file" className="sr-only" accept=".json,application/json" onChange={(e) => { void open(e.target.files?.[0]); e.target.value = ''; }} /></label>
        <button type="button" className="btn" onClick={() => { setX(blankIncident(x.timeZone)); setPm(''); }}>Clear</button>
        <span role="status" className="muted">{note}</span>
      </div>
      <p className="muted">Nothing is saved in the browser. Download the incident to continue tomorrow, then open the file here.</p>

      <div className="bp-form">
        <fieldset>
          <legend>The incident</legend>
          <label htmlFor={f('title')}>Title (plain language)</label>
          <input id={f('title')} value={x.title} placeholder="Sales dashboard shows yesterday's numbers" onChange={(e) => set('title', e.target.value)} />
          <label htmlFor={f('status')}>Status</label>
          <select id={f('status')} value={x.status} onChange={(e) => set('status', e.target.value as Status)}>
            {STATUSES.map((s) => <option key={s} value={s}>{STATUS_NAME[s]}</option>)}
          </select>
          <label htmlFor={f('problem')}>Problem type</label>
          <select id={f('problem')} value={x.problem} onChange={(e) => set('problem', e.target.value as Problem)}>
            {PROBLEMS.map((p) => <option key={p} value={p}>{PROBLEM_NAME[p]}</option>)}
          </select>
        </fieldset>

        <fieldset>
          <legend>Severity</legend>
          {SEVERITIES.map((s) => (
            <label key={s} className="jf-check"><input type="radio" name={f('sev')} checked={x.severity === s} onChange={() => set('severity', s)} /> <strong>{s}</strong> <span className="muted">{x.severityDefs[s]}</span></label>
          ))}
          <details className="lm-ddl">
            <summary>Edit the definitions</summary>
            {SEVERITIES.map((s) => (
              <div key={s}><label htmlFor={f(`def-${s}`)}>{s}</label><input id={f(`def-${s}`)} value={x.severityDefs[s]} onChange={(e) => set('severityDefs', { ...x.severityDefs, [s]: e.target.value } as Record<Severity, string>)} /></div>
            ))}
          </details>
        </fieldset>

        <fieldset>
          <legend>Impact</legend>
          <Tags id={f('assets')} label="What's affected (tables, dashboards, reports)" values={x.assets} onChange={(v) => set('assets', v)} />
          <Tags id={f('aud')} label="Who's affected (teams, audiences)" values={x.audiences} onChange={(v) => set('audiences', v)} />
          <label htmlFor={f('range')}>Affected data range</label>
          <input id={f('range')} value={x.dataRange} placeholder="orders from Dec 17 onward" onChange={(e) => set('dataRange', e.target.value)} />
          <label htmlFor={f('work')}>Workaround (optional)</label>
          <input id={f('work')} value={x.workaround} placeholder="Use the Finance extract from 9am instead" onChange={(e) => set('workaround', e.target.value)} />
          <label htmlFor={f('decision')}>Decision leadership needs to make (optional)</label>
          <input id={f('decision')} value={x.decision} onChange={(e) => set('decision', e.target.value)} />
        </fieldset>

        <fieldset>
          <legend>Times</legend>
          <label htmlFor={f('tz')}>Time zone</label>
          <select id={f('tz')} value={x.timeZone} onChange={(e) => set('timeZone', e.target.value)}>
            {(zones.includes(x.timeZone) ? zones : [x.timeZone, ...zones]).map((z) => <option key={z} value={z}>{z}</option>)}
          </select>
          <label htmlFor={f('start')}>Started</label>
          <input id={f('start')} type="datetime-local" value={x.startedAt} onChange={(e) => set('startedAt', e.target.value)} />
          <label htmlFor={f('detect')}>Detected</label>
          <input id={f('detect')} type="datetime-local" value={x.detectedAt} onChange={(e) => set('detectedAt', e.target.value)} />
          <label htmlFor={f('eta')}>ETA (optional; leave empty unless you are confident)</label>
          <input id={f('eta')} type="datetime-local" value={x.eta} onChange={(e) => set('eta', e.target.value)} />
          <label htmlFor={f('next')}>Next update by{resolved ? ' (not needed when Resolved)' : ' (required)'}</label>
          <input id={f('next')} type="datetime-local" value={x.nextUpdate} aria-required={!resolved} onChange={(e) => set('nextUpdate', e.target.value)} />
        </fieldset>

        <fieldset>
          <legend>Cause and owner</legend>
          <label className="jf-check"><input type="radio" name={f('cause')} checked={x.causeKnown} onChange={() => set('causeKnown', true)} /> Known</label>
          <label className="jf-check"><input type="radio" name={f('cause')} checked={!x.causeKnown} onChange={() => set('causeKnown', false)} /> Not yet known</label>
          <label htmlFor={f('causetext')}>Cause (optional)</label>
          <input id={f('causetext')} value={x.cause} onChange={(e) => set('cause', e.target.value)} />
          <label htmlFor={f('owner')}>Owner (optional)</label>
          <input id={f('owner')} value={x.owner} onChange={(e) => set('owner', e.target.value)} />
          <label htmlFor={f('ticket')}>Ticket link (optional)</label>
          <input id={f('ticket')} value={x.ticket} onChange={(e) => set('ticket', e.target.value)} />
        </fieldset>

        {resolved && (
          <fieldset>
            <legend>Resolved</legend>
            <label htmlFor={f('resat')}>Resolved at</label>
            <input id={f('resat')} type="datetime-local" value={x.resolvedAt} onChange={(e) => set('resolvedAt', e.target.value)} />
            <label htmlFor={f('corr')}>What was corrected (required)</label>
            <input id={f('corr')} value={x.corrected} onChange={(e) => set('corrected', e.target.value)} />
            <label htmlFor={f('crange')}>Which data is now correct (required)</label>
            <input id={f('crange')} value={x.correctRange} onChange={(e) => set('correctRange', e.target.value)} />
            <label htmlFor={f('refresh')}>Does anyone need to rerun or refresh anything? (required)</label>
            <input id={f('refresh')} value={x.refresh} placeholder="Nobody needs to do anything" onChange={(e) => set('refresh', e.target.value)} />
          </fieldset>
        )}
      </div>

      <section aria-labelledby={f('tl')}>
        <h2 id={f('tl')}>Timeline</h2>
        <p className="muted">Entries carry across updates (and into the download). Engineering updates and the postmortem list them.</p>
        <ol className="iu-timeline">
          {[...x.timeline].map((e, i) => ({ e, i })).sort((a, b) => a.e.at.localeCompare(b.e.at)).map(({ e, i }) => (
            <li key={i}>
              <span>{e.at.replace('T', ' ')}: {e.text}</span>{' '}
              <button type="button" className="linkish" aria-label={`Remove timeline entry: ${e.text}`} onClick={() => set('timeline', x.timeline.filter((_, j) => j !== i))}>Remove</button>
            </li>
          ))}
        </ol>
        <div className="se-add">
          <label className="se-field">When<input type="datetime-local" value={entry.at} onChange={(e) => setEntry((o) => ({ ...o, at: e.target.value }))} /></label>
          <label className="se-field se-grow">What happened<input value={entry.text} onChange={(e) => setEntry((o) => ({ ...o, text: e.target.value }))} /></label>
          <button type="button" className="btn" disabled={!entry.text.trim()} onClick={() => { set('timeline', [...x.timeline, { at: entry.at || nowWall(x.timeZone), text: entry.text.trim() }]); setEntry({ at: '', text: '' }); }}>Add entry</button>
        </div>
      </section>

      <section aria-labelledby={f('out')}>
        <h2 id={f('out')}>The update</h2>
        <div className="mm-mode" role="group" aria-label="Audience">
          {AUDIENCES.map((a) => <button key={a} type="button" className="btn" aria-pressed={audience === a} onClick={() => setAudience(a)}>{AUDIENCE_NAME[a]}</button>)}
        </div>
        <div className="mm-mode" role="group" aria-label="Channel">
          {CHANNELS.map((c) => <button key={c} type="button" className="btn" aria-pressed={channel === c} onClick={() => setChannel(c)}>{CHANNEL_NAME[c]}</button>)}
        </div>
        {'blocked' in out ? (
          <div role="alert" className="dk-conflicts">
            <p><strong>Not ready to send:</strong></p>
            <ul>{out.blocked.map((b) => <li key={b}>{b}</li>)}</ul>
          </div>
        ) : (
          <>
            <div className="lm-actions">
              <button type="button" className="btn primary" onClick={() => copy(outText, `${AUDIENCE_NAME[audience]} update (${CHANNEL_NAME[channel]})`)}>Copy {CHANNEL_NAME[channel]} update</button>
            </div>
            <pre className="bp-pre iu-out" tabIndex={0} aria-label={`${AUDIENCE_NAME[audience]} update, ${CHANNEL_NAME[channel]}`}><code>{outText}</code></pre>
          </>
        )}
        {tips.length > 0 && (
          <div className="bp-note">
            <p><strong>Wording hints for {AUDIENCE_NAME[audience].toLowerCase()}</strong> (not blocking):</p>
            <ul>
              {tips.map((t, i) => (
                <li key={i}>{t.kind === 'jargon' ? <>Jargon in {t.field}: "<strong>{t.found}</strong>". Try "{t.suggestion}".</> : <>Blame wording in {t.field}: "<strong>{t.found}</strong>". {t.suggestion}</>}</li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {resolved && (
        <section aria-labelledby={f('pm')}>
          <h2 id={f('pm')}>Postmortem</h2>
          <div className="lm-actions">
            <button type="button" className="btn" onClick={() => setPm(postmortem(x))}>Write postmortem outline</button>
            {pm && <button type="button" className="btn primary" onClick={() => copy(pm, 'postmortem outline (Markdown)')}>Copy postmortem</button>}
            {pm && <button type="button" className="btn" onClick={() => download('postmortem.md', pm, 'text/markdown')}>Download .md</button>}
          </div>
          {pm && <pre className="bp-pre" tabIndex={0} aria-label="Postmortem outline"><code>{pm}</code></pre>}
        </section>
      )}
    </div>
  );
}

/** A tag input: type and press Enter (or a comma) to add; each tag has a remove button. */
function Tags({ id, label, values, onChange }: { id: string; label: string; values: string[]; onChange: (v: string[]) => void }) {
  const [draft, setDraft] = useState('');
  const add = () => {
    const t = draft.trim().replace(/,$/, '').trim();
    if (t && !values.includes(t)) onChange([...values, t]);
    setDraft('');
  };
  const key = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(); }
    else if (e.key === 'Backspace' && !draft && values.length) onChange(values.slice(0, -1));
  };
  return (
    <div>
      <label htmlFor={id}>{label}</label>
      {values.length > 0 && (
        <ul className="iu-tags">
          {values.map((v) => <li key={v} className="tag">{v} <button type="button" className="linkish" aria-label={`Remove ${v}`} onClick={() => onChange(values.filter((x) => x !== v))}>✕</button></li>)}
        </ul>
      )}
      <input id={id} value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={key} onBlur={add} aria-describedby={`${id}-hint`} />
      <span id={`${id}-hint`} className="muted iu-hint">Press Enter after each one.</span>
    </div>
  );
}
