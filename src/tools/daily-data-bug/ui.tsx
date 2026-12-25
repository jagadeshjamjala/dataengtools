import { useEffect, useMemo, useState } from 'react';
import type { ToolUIProps } from '../../components/ToolMount';
import { config } from '../../config';
import { readPractice, writePractice } from '../../lib/prefs';
import { toolById, toolUrl } from '../../registry';
import { causes, type CauseId } from '../../practice/causes';
import { dayNumber, puzzleFor } from './logic/daily';
import { guess, MAX_GUESSES, readProgress, shareText, stats, status, type Play, type Progress } from './logic/game';
import { DIALECT_NAME, tablesOf } from './logic/puzzles';

const BASE = import.meta.env.BASE_URL;
const KEY = 'det:databug';
const SHARE_URL = `${config.site}${config.base}lab/daily-data-bug/`;
const answerOf = (n: number) => puzzleFor(n).puzzle.answer;

function ToolLink({ id }: { id: string }) {
  const t = toolById(id);
  const href = t && toolUrl(t, BASE);
  return href ? <a href={href}>{t.name}</a> : null;
}

export default function DailyDataBug(_: ToolUIProps) {
  // Set after hydration: the page is built ahead of time, and the number depends on the visitor's local date.
  // shortcut: a page left open past midnight keeps yesterday's number until reload; fine for a daily puzzle.
  const [today, setToday] = useState<number | null>(null);
  const [n, setN] = useState(1);
  const [progress, setProgress] = useState<Progress>({});
  const [note, setNote] = useState('');
  useEffect(() => {
    const t = dayNumber(new Date(), config.dataBugLaunch);
    setToday(t);
    setN(t);
    setProgress(readProgress(readPractice(KEY)));
  }, []);

  const { puzzle: p, replay } = puzzleFor(n);
  const tables = useMemo(() => tablesOf(p.setupSql), [p]);
  const isToday = n === today;
  const play: Play = progress[n] ?? { guesses: [], hint: false, daily: isToday };
  const st = status(play, p.answer);
  const done = st !== 'playing';
  const left = MAX_GUESSES - play.guesses.length;

  const save = (next: Play) => {
    const all = { ...progress, [n]: next };
    setProgress(all);
    writePractice(KEY, all);
  };
  const pick = (c: CauseId) => {
    const next = guess(play, c, p.answer);
    if (next === play) return;
    save(next);
    const s = status(next, p.answer);
    setNote(s === 'won' ? 'Right!' : s === 'lost' ? 'Not that one. Out of guesses: the answer is below.' : `Not that one. ${MAX_GUESSES - next.guesses.length} left.`);
  };
  const share = async () => {
    try { await navigator.clipboard.writeText(shareText(n, play, p.answer, SHARE_URL)); setNote('Copied your result. It never includes the answer.'); }
    catch { setNote('Copy failed: your browser blocked clipboard access.'); }
  };
  const open = (k: number) => { setN(k); setNote(''); scrollTo(0, 0); };

  if (today === null) return <div className="lm db"><p role="status">Loading today's puzzle…</p></div>;
  const s = stats(progress, answerOf, today);
  const real = causes[p.answer].tool;

  return (
    <div className="lm db" data-ready>
      <div className="db-top">
        <h2>
          Data Bug #{n}
          {replay && <span className="badge">replay</span>}
          {!isToday && <span className="badge">archive</span>}
        </h2>
        <p className="muted">{p.title} · {p.level} · {DIALECT_NAME[p.dialect]}</p>
      </div>
      {!isToday && (
        <p className="muted">From the archive: it doesn't count toward your streak.{' '}
          <button type="button" className="btn ghost" onClick={() => open(today)}>Back to today's bug</button></p>
      )}

      <blockquote className="db-story">{p.story}</blockquote>

      <h3>The query{p.dialect !== 'any' && <span className="muted"> ({DIALECT_NAME[p.dialect]})</span>}</h3>
      <pre className="db-sql">{p.query}</pre>

      <h3>The tables</h3>
      {tables.map((t) => (
        <div key={t.name} className="db-table" role="region" aria-label={`Table ${t.name}`} tabIndex={0}>
          <table>
            <caption>{t.name}</caption>
            <thead><tr>{t.columns.map((c) => <th key={c.name} scope="col">{c.name} <span className="muted">{c.type}</span></th>)}</tr></thead>
            <tbody>{t.rows.map((r, i) => <tr key={i}>{r.map((v, j) => <td key={j}>{v === null ? <span className="muted">NULL</span> : v}</td>)}</tr>)}</tbody>
          </table>
        </div>
      ))}

      <dl className="lm-compare db-result">
        <dt>It returned</dt><dd><pre>{p.got}</pre></dd>
        <dt>It should return</dt><dd><pre>{p.expected}</pre></dd>
      </dl>

      <h3>What's the bug?</h3>
      <p className="muted">{done ? 'Finished.' : `${left} guess${left === 1 ? '' : 'es'} left. Wrong guesses stay marked.`}</p>
      <ul className="db-options">
        {p.options.map((o) => {
          const picked = play.guesses.includes(o);
          const mark = picked ? (o === p.answer ? 'right' : 'wrong') : done && o === p.answer ? 'right' : '';
          return (
            <li key={o}>
              <button type="button" className={`btn ${mark}`} disabled={done || picked} onClick={() => pick(o)}>
                {mark === 'wrong' ? '✕ ' : mark === 'right' ? '✓ ' : ''}{causes[o].label}
                {mark && <span className="sr-only">{mark === 'wrong' ? ' (wrong)' : ' (the answer)'}</span>}
              </button>
            </li>
          );
        })}
      </ul>
      <div className="lm-actions">
        <button type="button" className="btn" disabled={play.hint || done} onClick={() => save({ ...play, hint: true })}>Show a hint</button>
        <span role="status" className="muted">{note}</span>
      </div>
      {play.hint && <p className="iu-hint">💡 {p.hint}</p>}

      {done && (
        <section className="lm-finding db-answer" aria-labelledby="db-answer-h">
          <h3 id="db-answer-h">{st === 'won' ? `Solved in ${play.guesses.length}/${MAX_GUESSES}` : 'Out of guesses'}{play.hint ? ', with the hint' : ''}</h3>
          <p>The bug: <strong>{causes[p.answer].label}</strong>.</p>
          <p>{p.explanation}</p>
          {p.note && <p className="muted">{p.note}</p>}
          <h4>The fix</h4>
          <pre className="db-sql">{p.fixedQuery}</pre>
          <dl className="lm-compare db-result">
            <dt>Before</dt><dd><pre>{p.got}</pre></dd>
            <dt>After</dt><dd><pre>{p.expected}</pre></dd>
          </dl>
          {real && <p>The real tool for this: <ToolLink id={real} />{p.seeAlso && <>. See also <ToolLink id={p.seeAlso} /></>}.</p>}
          <div className="lm-actions">
            <button type="button" className="btn primary" onClick={share}>Copy your result</button>
          </div>
        </section>
      )}

      <section aria-labelledby="db-stats-h">
        <h3 id="db-stats-h">Your stats</h3>
        <dl className="db-stats">
          <div><dt>Played</dt><dd>{s.played}</dd></div>
          <div><dt>Win %</dt><dd>{s.winPct}</dd></div>
          <div><dt>Current streak</dt><dd>{s.current}</dd></div>
          <div><dt>Best streak</dt><dd>{s.best}</dd></div>
        </dl>
        <p className="muted">Guesses needed (today's puzzles only):</p>
        <ul className="db-dist">
          {s.dist.map((c, i) => (
            <li key={i}>
              <span>{i < 3 ? i + 1 : 'X'}</span>
              <span className="pq-bar"><span style={{ width: `${s.played ? (c / s.played) * 100 : 0}%` }} /></span>
              <span>{c}</span>
            </li>
          ))}
        </ul>
        <p className="muted">Kept in this browser only: puzzle numbers and which answers you picked.</p>
      </section>

      {today > 1 && (
        <details className="db-archive">
          <summary>Archive ({today - 1} earlier bug{today > 2 ? 's' : ''})</summary>
          <ul>
            {Array.from({ length: today - 1 }, (_, i) => today - 1 - i).map((k) => {
              const q = puzzleFor(k).puzzle;
              const r = progress[k] ? status(progress[k], q.answer) : null;
              return (
                <li key={k}>
                  <button type="button" className="btn ghost" onClick={() => open(k)}>#{k} {q.title}</button>{' '}
                  <span className="muted">{r === 'won' ? `solved ${progress[k].guesses.length}/${MAX_GUESSES}` : r === 'lost' ? 'not solved' : r ? 'started' : 'not played'}</span>
                </li>
              );
            })}
          </ul>
        </details>
      )}
    </div>
  );
}
