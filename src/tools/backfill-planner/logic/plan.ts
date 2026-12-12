import { addDays, daysInMonth, fromDays, isValidYmd, nextMonthStart, toDays, type Ymd } from './dates';
import { instantOf, isValidZone, wallOf } from './zone';
import { COLUMN_RULE, isColumnName, isTableName, TABLE_RULE } from '../../../lib/sqlName';

export type ChunkSize = 'day' | 'week' | 'month';
export type Output = 'airflow2' | 'airflow3' | 'dbt' | 'sql';

export type Inputs = {
  start: Ymd;
  end: Ymd; // exclusive
  chunk: ChunkSize;
  minutesPerChunk: number;
  parallel: number;
  table: string;
  dateColumn: string;
  job: string; // Airflow dag_id or dbt model selector
  output: Output;
  timeZone: string;
  runFrom?: { date: Ymd; time: string }; // when the backfill starts, wall clock in timeZone
  blackout?: { from: string; to: string }; // 'HH:MM' wall clock in timeZone; may wrap midnight
};

export type Chunk = { start: Ymd; end: Ymd; days: number; partial: boolean };

export type Plan = {
  chunks: Chunk[];
  waves: number;
  estimateMinutes: number; // ceil(chunks / parallel) * minutes, ignoring the blackout
  startMs: number | null;
  finishMs: number | null;
  delayMinutes: number; // added by the blackout window
  commands: string[];
  sql: string[];
  notes: string[];
  warnings: string[];
};

export type Result = { ok: true; plan: Plan } | { ok: false; errors: string[] };

// Job names end up in shell commands: no shell metacharacters, and never a leading '-' (it would be read as an
// option, e.g. a pasted "--select --full-refresh" would rebuild tables). Commands also single-quote the name.
const JOB = /^[A-Za-z0-9_][A-Za-z0-9_.\-+:/*]*$/;
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

export const checklist = [
  'Downstream jobs that read this table are paused.',
  'Source retention covers the whole range (oldest data still exists).',
  'Schema is unchanged across the range (no columns added or retyped mid-range).',
  'Row counts by chunk are compared before and after.',
  'Alerts are muted for the run, then restored afterwards.',
];

export function chunkRange(start: Ymd, end: Ymd, size: ChunkSize): Chunk[] {
  const out: Chunk[] = [];
  const endN = toDays(end);
  let s = toDays(start);
  while (s < endN) {
    const sYmd = fromDays(s);
    const nominalEnd = size === 'day' ? s + 1 : size === 'week' ? s + 7 : toDays(nextMonthStart(sYmd));
    const e = Math.min(nominalEnd, endN);
    const [y, m, d] = sYmd.split('-').map(Number);
    const full = size === 'month' ? d === 1 && e - s === daysInMonth(y, m) : e === nominalEnd;
    out.push({ start: sYmd, end: fromDays(e), days: e - s, partial: !full });
    s = e;
  }
  return out;
}

function validate(i: Inputs): string[] {
  const errs: string[] = [];
  if (!isValidYmd(i.start)) errs.push('Start date is not a valid date (YYYY-MM-DD).');
  if (!isValidYmd(i.end)) errs.push('End date is not a valid date (YYYY-MM-DD).');
  if (!errs.length && toDays(i.start) >= toDays(i.end)) errs.push('Start date must be before the end date (the end date is exclusive).');
  if (!(Number.isFinite(i.minutesPerChunk) && i.minutesPerChunk > 0)) errs.push('Minutes per chunk must be more than 0.');
  if (!(Number.isInteger(i.parallel) && i.parallel >= 1)) errs.push('Parallel chunks must be a whole number, 1 or more.');
  if (!isTableName(i.table)) errs.push(`Target table is required and may only use ${TABLE_RULE}.`);
  if (!isColumnName(i.dateColumn)) errs.push(`Date column is required and may only use ${COLUMN_RULE}.`);
  if (i.output !== 'sql' && !JOB.test(i.job)) errs.push(`${i.output === 'dbt' ? 'dbt model' : 'DAG id'} must start with a letter, digit or _, and may only use letters, digits and _ . - + : / *`);
  if (!isValidZone(i.timeZone)) errs.push('Unknown time zone.');
  if (i.runFrom && (!isValidYmd(i.runFrom.date) || !HHMM.test(i.runFrom.time))) errs.push('Start time is not valid.');
  if (i.blackout) {
    if (!HHMM.test(i.blackout.from) || !HHMM.test(i.blackout.to)) errs.push('Blackout times must be HH:MM.');
    else if (i.blackout.from === i.blackout.to) errs.push('The blackout window must start and end at different times.');
  }
  return errs;
}

const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

/** Earliest instant >= t at which a wave of `dur` minutes finishes before the next blackout. */
function fitWave(t: number, dur: number, tz: string, from: string, to: string): number {
  const [fh, fm] = from.split(':').map(Number);
  const [th, tm] = to.split(':').map(Number);
  const wraps = minutesOf(to) <= minutesOf(from);
  for (let guard = 0; guard < 1000; guard++) {
    const w = wallOf(t, tz);
    const day0 = toDays(`${w.y}-${String(w.m).padStart(2, '0')}-${String(w.d).padStart(2, '0')}`);
    const waveEnd = t + dur * 60000;
    let moved = false;
    for (let d = day0 - 1; d <= day0 + Math.ceil(dur / 1440) + 1; d++) {
      const [y, m, dd] = fromDays(d).split('-').map(Number);
      const [y2, m2, d2] = fromDays(wraps ? d + 1 : d).split('-').map(Number);
      const bs = instantOf({ y, m, d: dd, hh: fh, mm: fm }, tz);
      const be = instantOf({ y: y2, m: m2, d: d2, hh: th, mm: tm }, tz);
      if (t < be && waveEnd > bs) {
        t = be;
        moved = true;
        break;
      }
    }
    if (!moved) return t;
  }
  return NaN;
}

export function plan(i: Inputs): Result {
  const errors = validate(i);
  if (errors.length) return { ok: false, errors };

  const chunks = chunkRange(i.start, i.end, i.chunk);
  const waves = Math.ceil(chunks.length / i.parallel);
  const estimateMinutes = waves * i.minutesPerChunk;
  const warnings: string[] = [];
  const notes: string[] = [];

  let startMs: number | null = null;
  let finishMs: number | null = null;
  let delayMinutes = 0;
  if (i.runFrom) {
    const [y, m, d] = i.runFrom.date.split('-').map(Number);
    const [hh, mm] = i.runFrom.time.split(':').map(Number);
    startMs = instantOf({ y, m, d, hh, mm }, i.timeZone);
    let t = startMs;
    if (i.blackout) {
      const gap = (minutesOf(i.blackout.from) - minutesOf(i.blackout.to) + 1440) % 1440;
      if (i.minutesPerChunk > gap) {
        return { ok: false, errors: [`No chunk can ever fit: each takes ${i.minutesPerChunk} minutes, but outside the blackout window there are only ${gap} minutes a day. Use smaller chunks or a shorter window.`] };
      }
      for (let k = 0; k < waves; k++) {
        t = fitWave(t, i.minutesPerChunk, i.timeZone, i.blackout.from, i.blackout.to);
        if (Number.isNaN(t)) return { ok: false, errors: ['No chunk can fit between blackout windows on these dates (daylight saving may shorten a day).'] };
        t += i.minutesPerChunk * 60000;
      }
      finishMs = t;
      delayMinutes = Math.round((finishMs - startMs) / 60000) - estimateMinutes;
      if (delayMinutes > 0) warnings.push(`The blackout window pushes the finish back by ${fmtDuration(delayMinutes)}.`);
    } else {
      finishMs = startMs + estimateMinutes * 60000;
    }
  }

  if (i.parallel > 1 && chunks.length > 1) {
    warnings.push(`${Math.min(i.parallel, chunks.length)} chunks run at once. Delete-then-insert on the same table in parallel can lock, queue or conflict. Check your warehouse, or run one chunk at a time.`);
  }
  const last = chunks[chunks.length - 1];
  if (chunks.length > 1 && last.partial) warnings.push(`The last chunk is partial: ${last.days} day${last.days > 1 ? 's' : ''} (${last.start} to ${last.end}, exclusive).`);
  if (chunks.length > 1 && chunks[0].partial) warnings.push(`The first chunk is partial: ${chunks[0].days} day${chunks[0].days > 1 ? 's' : ''} (${chunks[0].start} to ${chunks[0].end}, exclusive).`);

  const commands = chunks.map((c) => command(i, c));
  // Docs checked 2026-12-09:
  // Airflow 2: https://airflow.apache.org/docs/apache-airflow/2.10.5/cli-and-env-variables-ref.html (dags backfill -s/-e; inclusivity not stated)
  // Airflow 3: https://airflow.apache.org/docs/apache-airflow/stable/cli-and-env-variables-ref.html ("--to-date: Backfill window end (inclusive)")
  // dbt: https://docs.getdbt.com/docs/build/incremental-microbatch (--event-time-start/--event-time-end; inclusivity not stated; values are UTC)
  if (i.output === 'airflow2') notes.push("Airflow 2's docs don't say whether --end-date is inclusive. These commands assume it is and pass the chunk's last day, for a daily schedule. Check with --dry-run (-n) first.");
  if (i.output === 'airflow3') notes.push('Airflow 3 documents --to-date as inclusive, so each command passes the chunk\'s last day (logical dates, daily schedule). --reprocess-behavior completed reruns runs that already succeeded. Check with --dry-run first.');
  if (i.output === 'dbt') notes.push("dbt's docs don't say whether --event-time-end is inclusive; each batch filters >= start and < next start, so these commands pass the exclusive end. dbt treats these values as UTC. Try one small chunk first.");

  const sql = chunks.map((c) => chunkSql(i, c));
  return { ok: true, plan: { chunks, waves, estimateMinutes, startMs, finishMs, delayMinutes, commands, sql, notes, warnings } };
}

function command(i: Inputs, c: Chunk): string {
  const lastDay = addDays(c.end, -1);
  switch (i.output) {
    case 'airflow2':
      return `airflow dags backfill -s ${c.start} -e ${lastDay} '${i.job}'`;
    case 'airflow3':
      return `airflow backfill create --dag-id '${i.job}' --from-date ${c.start} --to-date ${lastDay} --reprocess-behavior completed`;
    case 'dbt':
      return `dbt run --select '${i.job}' --event-time-start "${c.start}" --event-time-end "${c.end}"`;
    case 'sql':
      return chunkSql(i, c);
  }
}

function chunkSql(i: Pick<Inputs, 'table' | 'dateColumn'>, c: Chunk): string {
  const where = `${i.dateColumn} >= DATE '${c.start}' AND ${i.dateColumn} < DATE '${c.end}'`;
  return [
    `-- chunk ${c.start} to ${c.end} (exclusive)`,
    'BEGIN TRANSACTION;',
    `DELETE FROM ${i.table} WHERE ${where};`,
    `INSERT INTO ${i.table}`,
    `SELECT /* your columns */ FROM /* your source */ WHERE ${where};`,
    'COMMIT;',
  ].join('\n');
}

export function fmtDuration(min: number): string {
  const d = Math.floor(min / 1440);
  const h = Math.floor((min % 1440) / 60);
  const m = Math.round(min % 60);
  return [d && `${d}d`, h && `${h}h`, (m || (!d && !h)) && `${m}m`].filter(Boolean).join(' ');
}

