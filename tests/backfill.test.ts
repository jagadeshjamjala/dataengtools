import { describe, expect, it } from 'vitest';
import { addDays, fromDays, toDays } from '../src/tools/backfill-planner/logic/dates';
import { chunkRange, plan, type Inputs } from '../src/tools/backfill-planner/logic/plan';
import { formatWall } from '../src/tools/backfill-planner/logic/zone';

const base: Inputs = {
  start: '2026-01-01', end: '2026-04-01', chunk: 'week', minutesPerChunk: 20, parallel: 3,
  table: 'analytics.orders', dateColumn: 'order_date', job: 'orders_daily', output: 'sql', timeZone: 'America/New_York',
};
const ok = (i: Partial<Inputs>) => {
  const r = plan({ ...base, ...i });
  if (!r.ok) throw new Error(r.errors.join('; '));
  return r.plan;
};

describe('acceptance', () => {
  it('2026-01-01 to 2026-04-01, 7-day chunks, 20 min, 3 parallel: 13 chunks, last 6 days, 100 minutes', () => {
    const p = ok({});
    expect(p.chunks).toHaveLength(13);
    expect(p.chunks.at(-1)).toMatchObject({ start: '2026-03-26', end: '2026-04-01', days: 6, partial: true });
    expect(p.estimateMinutes).toBe(100);
    expect(p.warnings.some((w) => w.includes('last chunk is partial'))).toBe(true);
  });
});

describe('calendar dates', () => {
  it('leap day is its own day chunk', () => {
    expect(chunkRange('2028-02-28', '2028-03-01', 'day').map((c) => c.start)).toEqual(['2028-02-28', '2028-02-29']);
    expect(chunkRange('2027-02-28', '2027-03-01', 'day').map((c) => c.start)).toEqual(['2027-02-28']);
    expect(addDays('2100-02-28', 1)).toBe('2100-03-01'); // not a leap year
    expect(addDays('2000-02-28', 1)).toBe('2000-02-29'); // is one
  });
  it('month chunks follow month ends, first and last may be partial', () => {
    const c = chunkRange('2026-01-31', '2026-03-15', 'month');
    expect(c.map((x) => [x.start, x.end, x.days, x.partial])).toEqual([
      ['2026-01-31', '2026-02-01', 1, true],
      ['2026-02-01', '2026-03-01', 28, false],
      ['2026-03-01', '2026-03-15', 14, true],
    ]);
    expect(chunkRange('2026-12-01', '2027-01-01', 'month')).toEqual([{ start: '2026-12-01', end: '2027-01-01', days: 31, partial: false }]);
  });
  it('a DST change does not move dates (US spring forward 2026-03-08, fall back 2026-11-01)', () => {
    expect(chunkRange('2026-03-07', '2026-03-10', 'day').map((c) => c.start)).toEqual(['2026-03-07', '2026-03-08', '2026-03-09']);
    expect(chunkRange('2026-10-31', '2026-11-03', 'day').map((c) => c.start)).toEqual(['2026-10-31', '2026-11-01', '2026-11-02']);
    expect(ok({ start: '2026-03-01', end: '2026-03-15', chunk: 'week' }).chunks.map((c) => c.end)).toEqual(['2026-03-08', '2026-03-15']);
  });
  it('round-trips every day for 500 years', () => {
    for (let n = toDays('1900-01-01'); n < toDays('2400-01-01'); n++) expect(toDays(fromDays(n))).toBe(n);
  });
});

describe('validation', () => {
  it('start >= end is an error', () => {
    expect(plan({ ...base, start: '2026-04-01', end: '2026-04-01' })).toMatchObject({ ok: false });
    expect(plan({ ...base, start: '2026-04-02', end: '2026-04-01' })).toMatchObject({ ok: false });
  });
  it('rejects unsafe names and bad numbers', () => {
    for (const bad of [{ table: 'orders; DROP TABLE x' }, { dateColumn: "d' OR 1=1" }, { table: '' }, { job: 'dag && rm -rf /', output: 'airflow2' as const }, { parallel: 0 }, { minutesPerChunk: -1 }, { start: '2026-02-30' }]) {
      expect(plan({ ...base, ...bad }).ok, JSON.stringify(bad)).toBe(false);
    }
  });
});

describe('output', () => {
  it('rerun-safe SQL deletes then inserts the half-open range in one transaction', () => {
    const sql = ok({}).sql[0];
    expect(sql).toContain('BEGIN TRANSACTION;');
    expect(sql).toContain("DELETE FROM analytics.orders WHERE order_date >= DATE '2026-01-01' AND order_date < DATE '2026-01-08';");
    expect(sql.indexOf('DELETE')).toBeLessThan(sql.indexOf('INSERT'));
    expect(sql.trim().endsWith('COMMIT;')).toBe(true);
  });
  it('Airflow end dates are the inclusive last day; dbt gets the exclusive end', () => {
    expect(ok({ output: 'airflow2' }).commands[0]).toBe('airflow dags backfill -s 2026-01-01 -e 2026-01-07 \'orders_daily\'');
    expect(ok({ output: 'airflow3' }).commands[0]).toBe('airflow backfill create --dag-id \'orders_daily\' --from-date 2026-01-01 --to-date 2026-01-07 --reprocess-behavior completed');
    expect(ok({ output: 'dbt' }).commands[0]).toBe('dbt run --select \'orders_daily\' --event-time-start "2026-01-01" --event-time-end "2026-01-08"');
  });
  it('warns about parallel delete/insert', () => {
    expect(ok({ parallel: 3 }).warnings.some((w) => w.includes('in parallel'))).toBe(true);
    expect(ok({ parallel: 1 }).warnings.some((w) => w.includes('in parallel'))).toBe(false);
  });
});

describe('schedule and blackout', () => {
  const tz = 'America/New_York';
  it('finish time without a blackout', () => {
    const p = ok({ runFrom: { date: '2026-01-05', time: '09:00' } });
    expect(formatWall(p.finishMs!, tz)).toBe('2026-01-05 10:40');
  });
  it('a chunk only starts if it can finish before the blackout', () => {
    // 5 waves of 20 min from 09:00; blackout 09:30-10:00 -> waves at 09:00, 10:00, 10:20, 10:40, 11:00 -> 11:20
    const p = ok({ runFrom: { date: '2026-01-05', time: '09:00' }, blackout: { from: '09:30', to: '10:00' } });
    expect(formatWall(p.finishMs!, tz)).toBe('2026-01-05 11:20');
    expect(p.delayMinutes).toBe(40);
    expect(p.warnings.some((w) => w.includes('pushes the finish back by 40m'))).toBe(true);
  });
  it('overnight windows wrap midnight', () => {
    // starts inside a 22:00-06:00 blackout: first wave waits until 06:00
    const p = ok({ parallel: 13, runFrom: { date: '2026-01-05', time: '23:00' }, blackout: { from: '22:00', to: '06:00' } });
    expect(formatWall(p.finishMs!, tz)).toBe('2026-01-06 06:20');
  });
  it('blackout across a DST change uses the wall clock of that day', () => {
    // 2026-03-08 springs forward at 02:00. Blackout 01:00-03:00 wall time is one real hour that night.
    const p = ok({ chunk: 'day', start: '2026-01-01', end: '2026-01-02', parallel: 1, minutesPerChunk: 30, runFrom: { date: '2026-03-08', time: '00:45' }, blackout: { from: '01:00', to: '03:00' } });
    expect(formatWall(p.finishMs!, tz)).toBe('2026-03-08 03:30');
  });
  it('says so when no chunk can ever fit', () => {
    const r = plan({ ...base, minutesPerChunk: 600, runFrom: { date: '2026-01-05', time: '09:00' }, blackout: { from: '18:00', to: '10:00' } });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[0]).toMatch(/No chunk can ever fit/);
  });
});

describe('property: chunks never overlap or leave gaps', () => {
  it('holds for 2,000 random ranges', () => {
    let seed = 42;
    const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2 ** 31), seed % n);
    // Collect problems and assert once: ~300k separate expect() calls were slow enough to time out under load.
    const bad: string[] = [];
    for (let k = 0; k < 2000; k++) {
      const s = toDays('2020-01-01') + rnd(3000);
      const e = s + 1 + rnd(800);
      const size = (['day', 'week', 'month'] as const)[rnd(3)];
      const c = chunkRange(fromDays(s), fromDays(e), size);
      const at = `${fromDays(s)}..${fromDays(e)} ${size}`;
      if (c[0].start !== fromDays(s) || c.at(-1)!.end !== fromDays(e)) bad.push(`${at}: ends`);
      for (let j = 0; j < c.length; j++) {
        if (toDays(c[j].end) - toDays(c[j].start) !== c[j].days || c[j].days <= 0) bad.push(`${at}: chunk ${j} size`);
        if (j > 0 && c[j].start !== c[j - 1].end) bad.push(`${at}: gap before chunk ${j}`);
      }
    }
    expect(bad).toEqual([]);
  });
});

describe('instantOf', async () => {
  const { instantOf } = await import('../src/tools/backfill-planner/logic/zone');
  const tz = 'America/New_York';
  it('normal, spring-forward gap and fall-back repeat', () => {
    expect(new Date(instantOf({ y: 2026, m: 1, d: 5, hh: 9, mm: 0 }, tz)).toISOString()).toBe('2026-01-05T14:00:00.000Z');
    expect(new Date(instantOf({ y: 2026, m: 3, d: 8, hh: 3, mm: 0 }, tz)).toISOString()).toBe('2026-03-08T07:00:00.000Z');
    expect(formatWall(instantOf({ y: 2026, m: 3, d: 8, hh: 2, mm: 30 }, tz), tz)).toBe('2026-03-08 03:30'); // 02:30 doesn't exist
    expect(new Date(instantOf({ y: 2026, m: 11, d: 1, hh: 1, mm: 30 }, tz)).toISOString()).toBe('2026-11-01T05:30:00.000Z'); // first 01:30 (EDT)
    expect(formatWall(instantOf({ y: 2026, m: 7, d: 1, hh: 12, mm: 0 }, 'Asia/Kolkata'), 'Asia/Kolkata')).toBe('2026-07-01 12:00');
  });
});

describe('fromPaste', async () => {
  const { fromPaste } = await import('../src/tools/backfill-planner/logic/fromPaste');
  it('reads Airflow 2, Airflow 3 and dbt commands; Airflow ends become exclusive', () => {
    expect(fromPaste('airflow dags backfill -s 2026-01-01 -e 2026-01-31 orders_daily')).toEqual({ output: 'airflow2', job: 'orders_daily', start: '2026-01-01', end: '2026-02-01' });
    expect(fromPaste('airflow backfill create --dag-id orders_daily --from-date 2026-01-01 --to-date 2026-01-31')).toEqual({ output: 'airflow3', job: 'orders_daily', start: '2026-01-01', end: '2026-02-01' });
    expect(fromPaste('dbt run --select fct_orders --event-time-start "2026-01-01" --event-time-end "2026-02-01"')).toEqual({ output: 'dbt', job: 'fct_orders', start: '2026-01-01', end: '2026-02-01' });
    expect(fromPaste('from 2026-04-01 to 2026-01-01')).toEqual({ start: '2026-01-01', end: '2026-04-01' });
    expect(fromPaste('nothing here')).toEqual({});
  });
});
