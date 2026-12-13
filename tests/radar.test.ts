import { describe, expect, it } from 'vitest';
import { profiles } from '../src/radar';
import { validate } from '../src/radar/logic/validate';
import { isStale, searchProfiles } from '../src/radar/logic/search';
import duckdb from '../src/radar/profiles/duckdb';
import { problems } from '../src/radar/types';
import { pagedTools, labToolsFor } from '../src/registry';
import { profileById } from '../src/radar';
import { knownTools } from '../src/radar/known';
import { findAlternatives } from '../src/radar/logic/alternatives';
import { buildStack, stackTools } from '../src/radar/logic/stack';

describe('radar profiles', () => {
  it('loads every profile, valid and with a unique id', () => {
    expect(profiles.length).toBeGreaterThanOrEqual(25);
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
    expect(searchProfiles(profiles, { q: 'orchestration' }).map((p) => p.id)).toEqual(['airflow', 'dagster', 'kestra']);
    expect(searchProfiles(profiles, { q: 'parquet' }).map((p) => p.id)).toContain('duckdb');
    expect(searchProfiles(profiles, { q: 'schedule pipeline' }).map((p) => p.id)).toEqual(['airflow', 'dagster', 'kestra']);
  });

  it('applies every chosen filter', () => {
    const r = searchProfiles(profiles, { q: '', difficulty: 'advanced', execution: 'cloud' });
    expect(r.map((p) => p.id)).toEqual(['iceberg', 'kafka', 'datahub', 'openmetadata', 'delta-lake'].sort((a, b) => profileById(a)!.name.localeCompare(profileById(b)!.name)));
    expect(searchProfiles(profiles, { q: '', license: 'source-available' }).map((p) => p.id)).toEqual(['lakefs']);
    expect(searchProfiles(profiles, { q: '', problem: 'compare-datasets' }).map((p) => p.id)).toEqual(['datacompy', 'duckdb', 'recce']);
    expect(searchProfiles(profiles, { q: '' })).toHaveLength(profiles.length);
  });

  it('marks a profile stale after 180 days', () => {
    expect(isStale('2026-01-01', '2026-06-30')).toBe(false); // 180 days
    expect(isStale('2026-01-01', '2026-07-01')).toBe(true);
  });
});

describe('radar coverage and Lab cross-links', () => {
  it('every "I want to solve…" choice returns at least one profile', () => {
    for (const id of Object.keys(problems) as (keyof typeof problems)[]) expect(searchProfiles(profiles, { q: '', problem: id }).length, id).toBeGreaterThan(0);
  });

  it('every Lab tool lists at least 2 related Radar profiles that exist, and each links back', () => {
    for (const t of pagedTools()) {
      expect(t.related?.length ?? 0, t.id).toBeGreaterThanOrEqual(2);
      for (const r of t.related!) {
        expect(profileById(r.id), `${t.id} → ${r.id}`).toBeDefined();
        expect(labToolsFor(r.id).map((x) => x.id)).toContain(t.id);
      }
    }
  });

  it('lakeFS (BSL) is shown as source-available, never as OSI open source', () => {
    const l = profileById('lakefs')!.license;
    expect([l.kind, l.osiApproved]).toEqual(['source-available', false]);
  });
});

describe('alternative finder', () => {
  it('known tools have unique ids, no clash with profiles, and at least one alternative each', () => {
    const ids = [...knownTools.map((t) => t.id), ...profiles.map((p) => p.id)];
    expect(new Set(ids).size).toBe(ids.length);
    for (const t of knownTools) {
      expect(t.solves.length, t.id).toBeGreaterThan(0);
      expect(t.solves.every((s) => s in problems), t.id).toBe(true);
      expect(findAlternatives(t, profiles).length, t.id).toBeGreaterThan(0);
    }
  });
  it('ranks by jobs covered, then open source, then name, and never lists the tool itself', () => {
    const p = (id: string, kind: 'permissive' | 'source-available', solves: string[]) =>
      ({ id, name: id, solves, license: { kind } }) as unknown as Parameters<typeof findAlternatives>[1][number];
    const list = [p('b', 'source-available', ['load-api', 'load-database']), p('a', 'source-available', ['load-api']), p('c', 'permissive', ['load-api']), p('x', 'permissive', ['load-api']), p('z', 'permissive', ['build-dashboards'])];
    const r = findAlternatives({ id: 'x', solves: ['load-api', 'load-database'] }, list);
    expect(r.map((a) => `${a.profile.id}:${a.covers.length}`)).toEqual(['b:2', 'c:1', 'a:1']);
  });
});

describe('stack builder', () => {
  const ids = (rows: ReturnType<typeof buildStack>) => rows.map((r) => r.candidates[0]?.id);
  it('every job has a suggestion without filters; open source only leaves a gap only where no open tool exists', () => {
    const jobs = Object.keys(problems) as (keyof typeof problems)[];
    for (const r of buildStack(jobs, profiles, { openOnly: false })) expect(r.candidates.length, r.job).toBeGreaterThan(0);
    const gaps = buildStack(jobs, profiles, { openOnly: true }).filter((r) => !r.candidates.length).map((r) => r.job);
    expect(gaps).toEqual(['version-data']); // lakeFS is source-available
  });
  it('prefers one tool that covers several chosen jobs', () => {
    const rows = buildStack(['find-data', 'track-lineage'], profiles, { openOnly: true });
    const [a, b] = ids(rows);
    expect(a).toBe(b); // DataHub or OpenMetadata covers both
    expect(stackTools(rows.map((r) => r.candidates[0]))).toHaveLength(1);
  });
  it('candidates only do the job and respect the filters', () => {
    for (const r of buildStack(['schedule-pipeline', 'build-dashboards'], profiles, { openOnly: true, execution: 'local' })) {
      for (const p of r.candidates) {
        expect(p.solves).toContain(r.job);
        expect(['permissive', 'copyleft']).toContain(p.license.kind);
        expect(p.execution).toContain('local');
      }
    }
  });
});
