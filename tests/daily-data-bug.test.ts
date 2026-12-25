// A zone with DST, so the day-number tests cross a 23- and a 25-hour day. Set before any Date is made.
process.env.TZ = 'America/New_York';

import { describe, expect, it } from 'vitest';
import { causes, type CauseId } from '../src/practice/causes';
import { toolById } from '../src/registry';
import { puzzles, tablesOf, type Puzzle } from '../src/tools/daily-data-bug/logic/puzzles';
import { dayNumber, puzzleFor } from '../src/tools/daily-data-bug/logic/daily';
import { guess, readProgress, shareText, stats, status, type Play } from '../src/tools/daily-data-bug/logic/game';
import { sql } from './helpers/duckdbNode';

/** A query's result as a puzzle shows it: one row per line, cells joined by " | ", text in single quotes. DuckDB
 * turns each value into text itself, so dates and decimals read as DuckDB prints them. */
async function rowsOf(q: string): Promise<(string | null)[][]> {
  const r = await sql(q);
  if (!('rows' in r)) throw new Error(r.error);
  return r.rows;
}

async function shown(query: string): Promise<string> {
  await sql(`CREATE TEMP TABLE r AS ${query.trim().replace(/;$/, '')}`);
  try {
    const types = (await rowsOf('SELECT column_type FROM (DESCRIBE r)')).map((r) => r[0]);
    const rows = await rowsOf('SELECT COLUMNS(*)::VARCHAR FROM r');
    return rows.map((r) => r.map((v, i) => (v === null ? 'NULL' : types[i] === 'VARCHAR' ? `'${v}'` : v)).join(' | ')).join('\n');
  } finally {
    await sql('DROP TABLE r');
  }
}

describe('every puzzle, run in DuckDB', () => {
  for (const p of puzzles) {
    it(`#${p.id} ${p.title}: the query returns "got" and the fix returns "expected"`, async () => {
      const tables = tablesOf(p.setupSql);
      for (const st of p.setupSql.split(/;\s*\n/)) await sql(st);
      try {
        expect(await shown(p.testQuery ?? p.query)).toBe(p.got);
        expect(await shown(p.testFixedQuery ?? p.fixedQuery)).toBe(p.expected);
        // The tables the page shows are the tables the query ran on.
        for (const t of tables) {
          const types = (await rowsOf(`SELECT column_type FROM (DESCRIBE ${t.name})`)).map((r) => r[0]);
          expect(t.columns.map((c) => c.type)).toEqual(types);
          const rows = await rowsOf(`SELECT COLUMNS(*)::VARCHAR FROM ${t.name}`);
          const norm = t.rows.map((r) => r.map((v, i) => (v !== null && types[i] === 'TIMESTAMP' && v.length === 16 ? `${v}:00` : v)));
          expect(norm).toEqual(rows);
        }
      } finally {
        for (const t of tables) await sql(`DROP TABLE IF EXISTS ${t.name}`);
      }
    });
  }
});

describe('puzzle list', () => {
  it('numbers the puzzles 1..n in launch order', () => {
    expect(puzzles.map((p) => p.id)).toEqual(puzzles.map((_, i) => i + 1));
  });
  it('gives 6 unique catalog causes, one of them the answer', () => {
    for (const p of puzzles) {
      expect(p.options, `#${p.id}`).toHaveLength(6);
      expect(new Set(p.options).size, `#${p.id}`).toBe(6);
      for (const o of p.options) expect(o in causes, `#${p.id} ${o}`).toBe(true);
      expect(p.options, `#${p.id}`).toContain(p.answer);
    }
  });
  it('never repeats an answer on consecutive days, cycling included', () => {
    puzzles.forEach((p, i) => expect(p.answer, `#${p.id}`).not.toBe(puzzles[(i + 1) % puzzles.length].answer));
  });
  it('puts test-only variants only on puzzles in a dialect DuckDB does not match, and links only live tools', () => {
    for (const p of puzzles) {
      if (p.testQuery || p.testFixedQuery) expect(p.dialect, `#${p.id}`).not.toMatch(/^(any|duckdb)$/);
      if (p.seeAlso) expect(toolById(p.seeAlso)?.status, `#${p.id}`).toBe('live');
    }
  });
  it('mostly juniors in the first week', () => {
    expect(puzzles.slice(0, 7).filter((p) => p.level === 'junior').length).toBeGreaterThanOrEqual(5);
  });
});

describe('tablesOf', () => {
  it("reads quoted text with '' and a trailing space, NULL and booleans", () => {
    const [t] = tablesOf("CREATE TABLE x (a VARCHAR, b BOOLEAN, c INTEGER);\nINSERT INTO x VALUES ('it''s, (1)', true, NULL), ('Boston ', FALSE, 2);");
    expect(t).toEqual({ name: 'x', columns: [{ name: 'a', type: 'VARCHAR' }, { name: 'b', type: 'BOOLEAN' }, { name: 'c', type: 'INTEGER' }], rows: [["it's, (1)", 'true', null], ['Boston ', 'false', '2']] });
  });
  it('refuses anything else', () => {
    expect(() => tablesOf('DROP TABLE x;')).toThrow(/Unsupported/);
  });
});

describe('day number', () => {
  const at = (y: number, m: number, d: number, h = 0, min = 0, s = 0) => new Date(y, m - 1, d, h, min, s);
  it('the test really runs in a zone with DST', () => {
    expect(at(2027, 3, 13, 12).getTimezoneOffset()).not.toBe(at(2027, 3, 15, 12).getTimezoneOffset());
  });
  it('is 1 on launch day and changes at local midnight, not before', () => {
    expect(dayNumber(at(2026, 12, 26, 0, 0, 0), '2026-12-26')).toBe(1);
    expect(dayNumber(at(2026, 12, 26, 23, 59, 59), '2026-12-26')).toBe(1);
    expect(dayNumber(at(2026, 12, 27, 0, 0, 0), '2026-12-26')).toBe(2);
    expect(dayNumber(at(2026, 12, 20), '2026-12-26')).toBe(1); // before launch: #1
  });
  it('steps by exactly one across the spring-forward and fall-back days', () => {
    const base = dayNumber(at(2027, 3, 13, 23, 59, 59), '2026-12-26');
    expect(dayNumber(at(2027, 3, 14, 0, 0, 0), '2026-12-26')).toBe(base + 1);
    expect(dayNumber(at(2027, 3, 14, 23, 59, 59), '2026-12-26')).toBe(base + 1); // a 23-hour day
    expect(dayNumber(at(2027, 3, 15, 0, 0, 0), '2026-12-26')).toBe(base + 2);
    const fall = dayNumber(at(2027, 11, 7, 0, 30), '2026-12-26');
    expect(dayNumber(at(2027, 11, 7, 23, 59, 59), '2026-12-26')).toBe(fall); // a 25-hour day
    expect(dayNumber(at(2027, 11, 8, 0, 0, 0), '2026-12-26')).toBe(fall + 1);
  });
  it('cycles from #1 when the list runs out, marked as a replay', () => {
    expect(puzzleFor(1)).toEqual({ puzzle: puzzles[0], replay: false });
    expect(puzzleFor(puzzles.length)).toEqual({ puzzle: puzzles.at(-1), replay: false });
    expect(puzzleFor(puzzles.length + 2)).toEqual({ puzzle: puzzles[1], replay: true });
  });
});

describe('game and share text', () => {
  const p1 = puzzles[0] as Puzzle;
  const wrong = p1.options.filter((o) => o !== p1.answer) as CauseId[];
  const play = (guesses: CauseId[], hint = false): Play => ({ guesses, hint, daily: true });
  const URL = 'https://example.test/lab/daily-data-bug/';

  it('allows 3 guesses, ignores repeats and guesses after the end', () => {
    let s = play([]);
    s = guess(s, wrong[0], p1.answer);
    expect(guess(s, wrong[0], p1.answer)).toBe(s);
    s = guess(guess(s, wrong[1], p1.answer), wrong[2], p1.answer);
    expect(status(s, p1.answer)).toBe('lost');
    expect(guess(s, p1.answer, p1.answer)).toBe(s);
    expect(status(play([wrong[0], p1.answer]), p1.answer)).toBe('won');
  });
  it('matches the brief exactly', () => {
    expect(shareText(12, play([wrong[0], p1.answer]), p1.answer, URL)).toBe(`Data Bug #12 🟥🟩 2/3\ndataengtools: ${URL}`);
    expect(shareText(12, play([wrong[0], p1.answer], true), p1.answer, URL)).toBe(`Data Bug #12 🟥🟩 2/3 💡\ndataengtools: ${URL}`);
    expect(shareText(3, play([p1.answer]), p1.answer, URL)).toBe(`Data Bug #3 🟩 1/3\ndataengtools: ${URL}`);
    expect(shareText(3, play(wrong.slice(0, 3)), p1.answer, URL)).toBe(`Data Bug #3 🟥🟥🟥 X/3\ndataengtools: ${URL}`);
  });
  it('never contains the answer or any cause', () => {
    for (const p of puzzles) {
      for (const g of [[p.answer], p.options.filter((o) => o !== p.answer).slice(0, 3)] as CauseId[][]) {
        const text = shareText(p.id, play(g, true), p.answer, URL).toLowerCase();
        for (const [id, c] of Object.entries(causes)) {
          expect(text).not.toContain(id.toLowerCase());
          expect(text).not.toContain(c.label.toLowerCase());
        }
        expect(text).not.toContain(p.title.toLowerCase());
      }
    }
  });
});

describe('stats and stored progress', () => {
  const answerOf = (n: number) => puzzleFor(n).puzzle.answer;
  const w = (n: number, tries = 1, daily = true): Play => {
    const a = answerOf(n);
    const wrong = puzzleFor(n).puzzle.options.filter((o) => o !== a).slice(0, tries - 1);
    return { guesses: [...wrong, a], hint: false, daily };
  };
  const lost = (n: number): Play => ({ guesses: puzzleFor(n).puzzle.options.filter((o) => o !== answerOf(n)).slice(0, 3), hint: false, daily: true });

  it('counts played, win %, streaks and the guess distribution from daily plays only', () => {
    const progress = { 1: w(1), 2: w(2, 2), 3: lost(3), 4: w(4, 3), 5: w(5), 6: w(6, 1, false), 7: w(7) };
    expect(stats(progress, answerOf, 7)).toEqual({ played: 6, winPct: 83, current: 1, best: 2, dist: [3, 1, 1, 1] });
  });
  it("doesn't break the streak before today's puzzle is finished", () => {
    const progress = { 4: w(4), 5: w(5), 6: { guesses: [], hint: false, daily: true } };
    expect(stats(progress, answerOf, 6).current).toBe(2);
    expect(stats(progress, answerOf, 7).current).toBe(0); // missed a day
  });
  it('keeps only well-formed progress', () => {
    const good = { guesses: ['FANOUT'], hint: true, daily: true };
    expect(readProgress({ 3: good, x: good, 0: good, 4: { guesses: ['NOPE'] }, 5: { guesses: ['FANOUT', 'FANOUT'] }, 6: null, 7: { guesses: 'FANOUT' } })).toEqual({ 3: good });
    for (const junk of [null, 'str', 1, [good]]) expect(readProgress(junk)).toEqual({});
  });
});
