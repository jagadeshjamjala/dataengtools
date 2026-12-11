import { describe, expect, it } from 'vitest';
import { profiles } from '../src/radar';
import { validate } from '../src/radar/logic/validate';
import { isStale, searchProfiles } from '../src/radar/logic/search';
import duckdb from '../src/radar/profiles/duckdb';

describe('radar profiles', () => {
  it('loads every profile, valid and with a unique id', () => {
    expect(profiles.length).toBeGreaterThanOrEqual(10);
    expect(new Set(profiles.map((p) => p.id)).size).toBe(profiles.length);
    for (const p of profiles) expect(validate(p, p.id), p.id).toEqual([]);
  });

  it('every license links to an actual license file', () => {
    for (const p of profiles) expect(p.license.file, p.id).toMatch(/\/blob\/[^/]+\/(LICENSE|COPYRIGHT)[^/]*$/);
  });

  it('a missing required field fails validation, and so the build', () => {
    for (const field of ['whenNot', 'problem', 'verified', 'sources', 'license'] as const) {
      const { [field]: _, ...rest } = duckdb;
      expect(validate(rest, 'duckdb').length, field).toBeGreaterThan(0);
    }
    expect(validate({ ...duckdb, license: { ...duckdb.license, file: '' } })).toContain('license.file must link to the actual license file');
    expect(validate(duckdb, 'other-name')[0]).toMatch(/must match the file name/);
  });

  it('never shows a free tier or source-available license as OSI open source', () => {
    expect(validate({ ...duckdb, license: { ...duckdb.license, kind: 'free-tier' } })).toContain('license.osiApproved conflicts with license.kind');
  });

  it('rejects a verified date in the future', () => {
    expect(validate({ ...duckdb, verified: '2999-01-01' })).toContain('verified must be a past YYYY-MM-DD date');
  });
});

describe('radar search', () => {
  it('matches name, category and problem words', () => {
    expect(searchProfiles(profiles, { q: 'duckdb' }).map((p) => p.id)).toEqual(['duckdb', 'dlt']); // dlt loads into DuckDB; name match first
    expect(searchProfiles(profiles, { q: 'orchestration' }).map((p) => p.id)).toEqual(['airflow', 'dagster']);
    expect(searchProfiles(profiles, { q: 'parquet' }).map((p) => p.id)).toContain('duckdb');
    expect(searchProfiles(profiles, { q: 'schedule pipeline' }).map((p) => p.id)).toEqual(['airflow', 'dagster']);
  });

  it('applies every chosen filter', () => {
    const r = searchProfiles(profiles, { q: '', difficulty: 'advanced', execution: 'cloud' });
    expect(r.map((p) => p.id)).toEqual(['iceberg', 'kafka']);
    expect(searchProfiles(profiles, { q: '', license: 'free-tier' })).toEqual([]);
    expect(searchProfiles(profiles, { q: '' })).toHaveLength(profiles.length);
  });

  it('marks a profile stale after 180 days', () => {
    expect(isStale('2026-01-01', '2026-06-30')).toBe(false); // 180 days
    expect(isStale('2026-01-01', '2026-07-01')).toBe(true);
  });
});
