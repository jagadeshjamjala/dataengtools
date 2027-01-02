# DataEngTools: build brief for Claude Code

Browser tools for the problems data engineers hit every day. Static, free, no login.
"DataEngTools" is a working name; keep it in one config value so it can change.

## How to work from this file

1. Read this whole file, then start Phase 0 only.
2. Build one phase at a time. Each phase ends with its "Done when" list passing, a commit, and a stop for review.
3. Phase 0 creates `CLAUDE.md` containing the Standing rules below, so later sessions keep to them.
4. If something here proves wrong or impossible, say so and propose a change. Do not work around it silently.

## Standing rules

- **User data never leaves the browser.** No backend, analytics on input, AI calls or third-party scripts. Enforce with a CSP: `connect-src 'self'`. Self-host fonts, WASM and workers.
- **Never put user input in a URL, localStorage or a log.** Only favorites, recents (tool IDs) and theme may be stored; wrap storage in try/catch.
- **Tool logic is pure TypeScript with no DOM access**, under `src/tools/<id>/logic/`, and has Vitest tests. UI only calls it.
- **Never overclaim.** A finding is "certain" only when the input proves it. Otherwise say "check this" and why.
- **Render user input as text**, never as HTML.
- Every tool has a "Try an example" button, a copy-result button, and works on a 375px phone.
- Keyboard accessible, visible focus, light and dark themes. Never use color alone to carry severity.
- Fixtures are invented (customers, orders). No employer or client SQL, names or data in this repo.
- No new dependency without stating why.

## Stack

| Need | Choice | Why |
|---|---|---|
| Site | Astro + TypeScript, static output | A real, indexable page per tool |
| Tool UI | React islands | SQL Flow Diagram is already React |
| Tests | Vitest; Playwright for one smoke test per tool | Logic is the risky part |
| File engine | DuckDB-Wasm, loaded only on the mismatch tool | Other pages stay light |
| Hosting | GitHub Pages via GitHub Actions | Same as DataEngReads |
| License | MIT | |

If no custom domain is set, GitHub Pages serves from `/<repo>/`: set Astro `site` and `base` from config and test built links under that path.

## Structure

```
src/
  config.ts              site name, tagline, sister-site links
  registry.ts            the single list of tools
  pages/index.astro
  pages/tools/[id].astro
  components/            PasteBox, CommandPalette, ToolCard, ToolShell
  lib/detect.ts          paste-box detection (pure)
  tools/
    migration-landmines/ ui.tsx  logic/  rules/  fixtures/
    backfill-planner/    ui.tsx  logic/
    mismatch/            ui.tsx  logic/
```

```ts
type Tool = {
  id: string; name: string;
  oneLiner: string;                 // the problem, in the user's words
  moment: 'migrating' | 'numbers-wrong' | 'backfilling' | 'understanding' | 'learning';
  keywords: string[];               // for search
  status: 'live' | 'soon';
  href?: string;                    // set only for tools hosted elsewhere
};
```

Adding a tool means one registry entry plus one folder. Homepage, search and sitemap all read the registry.

---

## Phase 0: the hub

**Homepage, top to bottom**

1. Headline: "Tools for the data day you're actually having."
2. Paste box: "Paste SQL or a command, or drop files." Below it: "Runs in your browser. Nothing is uploaded."
3. Tools grouped by moment: "I'm migrating", "Numbers don't match", "I'm backfilling", "What does this query do?", "I'm learning".
4. Footer: GitHub, DataEngTube, DataEngReads, "Suggest a tool" (GitHub issue).

**Paste-box detection** returns ranked suggestions with a reason. The user clicks one; never auto-redirect. Input is handed over in memory, so open the tool on the same page without a full reload.

| Input | Suggests |
|---|---|
| Two CSV/Parquet files | Why Don't They Match? |
| `MULTISET`, `VOLATILE TABLE`, `SEL `, `ZEROIFNULL`, `NOT CASESPECIFIC` | Migration Landmines (Teradata) |
| `[dbo].`, `GETDATE()`, `NOLOCK`, `SELECT TOP` | Migration Landmines (SQL Server) |
| `airflow ... backfill`, `dbt run/build`, or two dates | Backfill Planner |
| Other SQL with `WITH ... AS (` | SQL Flow Diagram, then Landmines |
| Nothing recognized | Show all tools; no error |

QUALIFY is not a Teradata signal: Snowflake, BigQuery and Databricks have it too.

SQL Flow Diagram, SkillSpider and DE Anatomy start as link cards. **Ask Jagadesh for their URLs; do not invent them.** A tool hosted elsewhere cannot receive pasted input, so its suggestion just opens it.

**Search:** Ctrl/Cmd+K opens a palette over the registry. Favorites and recents float to the top.

**Done when**
- [x] Site deploys from `main`, and links work under the configured base path
- [x] Every detection row above has a test
- [x] Palette works by keyboard alone
- [x] CSP is active with no console violations
- [x] Unbuilt tools show as "soon" and are not clickable

---

## Phase 1: Migration Landmines (flagship)

**Promise:** "Find the SQL that will run fine and return the wrong answer."

It is not a converter. Syntax that fails loudly is out of scope. v1 is Teradata or SQL Server **to Snowflake only**.

**Input:** source dialect, SQL, and optional `CREATE TABLE` DDL. DDL supplies column types, which lets "check" findings become "certain".

**Output:** findings in line order, each with: line highlight, severity, confidence, what the source does, what Snowflake does, a tiny example with both results, a suggested fix, and a docs link. Plus "Copy as Markdown" for a PR comment. If nothing fires: "No known landmines found. This checks N rules; it isn't proof the query is equivalent."

**Approach:** a tokenizer that understands comments, strings, quoted identifiers, parentheses and line numbers. Rules match tokens, never raw text, so nothing fires inside a comment or string. No full parser in v1.

```ts
type Rule = {
  id: string; source: 'teradata' | 'sqlserver'; title: string;
  severity: 'wrong-numbers' | 'wrong-rows' | 'subtle';
  sourceBehavior: string; targetBehavior: string;
  example: { sql: string; source: string; target: string };
  fix: string; docs: string;
  verified: boolean;      // true only after the behavior is confirmed (see below)
  detect(ctx: Ctx): { line: number; confidence: 'certain' | 'check'; why: string }[];
};
```

**Only rules with `verified: true` ship.** To verify: find it in official vendor docs, or run the example on a Snowflake trial. Put the evidence link in `docs`. TD01 to TD07 and their shared SQL Server counterparts are the best documented; confirm every one regardless.

### Teradata rules

| ID | Detect | Teradata | Snowflake | Fix |
|---|---|---|---|---|
| TD01 | Integer / integer | `7/2` = 3 | 3.500000 | `TRUNC(a/b)` |
| TD02 | Decimal cast to INTEGER | 1.6 gives 1 (truncates) | 2 (rounds) | `TRUNC(x)` before the cast |
| TD03 | Window aggregate with ORDER BY and no frame | Whole partition | Running total | State the frame explicitly |
| TD04 | `CREATE SET TABLE`, or neither SET nor MULTISET | INSERT-SELECT silently drops duplicate rows | Keeps them | Dedupe explicitly with DISTINCT/QUALIFY |
| TD05 | String equality, join, GROUP BY, DISTINCT | Case-insensitive by default in Teradata session mode | Case-sensitive | `UPPER()` both sides, or COLLATE |
| TD06 | String equality on CHAR/VARCHAR | Trailing spaces ignored | Significant | `RTRIM()` both sides |
| TD07 | UNION / UNION ALL with strings | First SELECT sets the width; later values may truncate | Not truncated | Cast explicitly to the intended width |
| TD08 | `SAMPLE n` | 100 = 100 rows; 0.1 = 10% | `SAMPLE (100)` = 100 percent | `SAMPLE (100 ROWS)` |
| TD09 | Ascending ORDER BY, especially ROW_NUMBER + QUALIFY | NULLs first | NULLs last | Add `NULLS FIRST` |
| TD10 | PRIMARY KEY / UNIQUE / UNIQUE PRIMARY INDEX | Enforced | Not enforced on standard tables | Add a duplicate test |

TD04: neither keyword means SET in Teradata mode but MULTISET in ANSI mode, so that case is always "check".

### SQL Server rules

| ID | Detect | SQL Server | Snowflake | Fix |
|---|---|---|---|---|
| MS01 | Integer / integer | `7/2` = 3 | 3.500000 | `TRUNC(a/b)` |
| MS02 | Decimal cast to INT | Truncates | Rounds | `TRUNC(x)` before the cast |
| MS03 | String equality, join, GROUP BY | Usually case-insensitive (depends on collation) | Case-sensitive | `UPPER()` or COLLATE |
| MS04 | String equality | Trailing spaces ignored | Significant | `RTRIM()` both sides |
| MS05 | PRIMARY KEY / UNIQUE | Enforced | Not enforced on standard tables | Add a duplicate test |
| MS06 | Ascending ORDER BY | NULLs first | NULLs last | Add `NULLS FIRST` |
| MS07 | `LEN(x)` | Ignores trailing spaces | Counts them | `LEN(RTRIM(x))` |
| MS08 | `CONCAT(a, b)` | NULL becomes empty string | Any NULL makes the result NULL | `COALESCE(x, '')` per argument |
| MS09 | `DATEDIFF(week, ...)` | Weeks start Sunday | Monday by default | Set WEEK_START, or rewrite |
| MS10 | `DATEPART(weekday, ...)` | Sunday = 1 (US default) | Sunday = 0 by default | Adjust, or set WEEK_START |

**Noise control.** TD05, TD06, TD09, MS03, MS04 and MS06 match nearly every query. Collapse each into a single grouped finding with a line count, ranked below specific findings. Raise it only when the ordering picks rows (ROW_NUMBER with QUALIFY or TOP) or when DDL shows a string column.

**Confidence examples:** `7/2` is certain. `qty/days` is "check" without DDL, certain if DDL says both are INTEGER, and silent if either is DECIMAL.

**Done when**
- [x] Each shipped rule has tests for: fires, must not fire, and inside a comment/string (must not fire)
- [x] The test below reports TD01, TD03 and TD09, with correct lines
- [x] 2,000 lines analyze in under 1 second without freezing the page
- [x] Malformed SQL produces partial results, never a crash

```sql
SEL store_id,
    7/2 AS half_week,
    SUM(sales) OVER (PARTITION BY store_id ORDER BY sale_dt) AS total
FROM sales  -- don't flag 9/4 in here
QUALIFY ROW_NUMBER() OVER (PARTITION BY store_id ORDER BY returned_dt) = 1;
```

---

## Phase 2: Backfill Planner

**Promise:** "Know how long the backfill takes, and how to rerun it safely, before you start."

**Inputs:** start date, end date (exclusive, and labeled so), chunk (day / 7 days / month), minutes per chunk, parallel chunks, target table, date column, output (Airflow 2, Airflow 3, dbt microbatch, plain SQL), and an optional "don't run between" window with time zone.

**Outputs**

1. Chunks, estimated duration, finish time.
2. Copyable commands per chunk.
3. Rerun-safe SQL: delete the chunk's range, then insert it, in one transaction, using `>= start AND < end`.
4. Checklist: downstream jobs paused, source retention covers the range, schema unchanged across the range, row counts by chunk compared, alerts muted, then restored.
5. Warnings: parallel chunks with delete/insert can lock or conflict; partial last chunk; blackout window pushes the finish.

**Rules**
- Duration = `ceil(chunks / parallel) * minutes`. Label it an estimate.
- Dates are calendar dates; never convert through UTC. Only the blackout window uses a time zone.
- A chunk starts only if it can finish before the blackout window. If no chunk can ever fit, say so.
- Check Airflow 2, Airflow 3 and dbt syntax, and whether each end date is inclusive, against current docs. Comment the link in code.
- Accept only `[A-Za-z0-9_.$"]` in table and column names, since output is SQL people will run.

**Done when**
- [x] 2026-01-01 to 2026-04-01 (exclusive), 7-day chunks, 20 min, 3 parallel gives 13 chunks, last one 6 days, 100 minutes
- [x] Tests cover leap day, month-end, a DST change, and start >= end
- [x] Chunks never overlap or leave gaps (property test)

---

## Phase 3: Why Don't They Match?

**Promise:** "Not just which rows differ. Why."

**Inputs:** two files (CSV or Parquet). User confirms key columns (suggest unique ones) and column mapping (match names ignoring case).

**Load CSV as all VARCHAR**, so `00123` survives. Cast only while testing a cause.

**Analysis**

1. Schema: columns on one side only.
2. Duplicate keys on each side: report them and exclude from value comparison, or one duplicate inflates every count.
3. Keys on one side only. Retry after trimming, uppercasing and stripping leading zeros; if they then match, that is the finding.
4. For keys on both sides, test each differing column for the causes below, in order. The first that makes the pair equal claims the row.
5. The rest is "Unexplained", with samples. Always show it; never force a cause.

| Order | Cause | Test |
|---|---|---|
| 1 | Trailing/leading spaces | Equal after trim |
| 2 | NULL vs blank | One NULL, the other empty or a literal 'NULL' |
| 3 | Case | Equal after lower() |
| 4 | Leading zeros | Equal after stripping, both digits only |
| 5 | Date format | Same instant once parsed; ambiguous day/month is "possible" |
| 6 | Time zone shift | One constant offset, a multiple of 15 min, on at least 80% of the column's differing timestamps. Two offsets an hour apart = daylight saving |
| 7 | Rounding | Equal at the coarser side's scale |
| 8 | Truncated text | One is a prefix of the other, and the shorter length is the column's max on that side |
| 9 | Sign or scale | Constant factor of -1, 100 or 1000 on at least 80% |

**Result reads like:** "430 rows differ in `updated_at`. 412 (96%) are exactly 5 hours apart: likely UTC vs Eastern. 18 unexplained." Then samples and a fix.

**No-export mode:** for people who can't export data. Enter table, keys and columns; get SQL for both systems (row count, distinct keys, NULLs, min/max/sum per column) to run and compare.

**DuckDB-Wasm cautions**
- Dynamically import it; show load progress.
- GitHub Pages cannot set cross-origin isolation headers, so use a single-threaded bundle.
- Parquet support may be an extension fetched at runtime from DuckDB's servers, which the CSP will block. Self-host a matching version, or ship CSV first. Do not loosen the CSP.
- Run in a worker. Warn above 200 MB total; fail with a clear message, not a frozen tab.
- Quote identifiers and bind values: column names come from files.

**Done when**
- [x] A fixture pair per cause is identified correctly, plus one pair with two causes mixed
- [x] An all-random pair reports 100% unexplained
- [x] Two 100,000-row CSVs finish in under 10 seconds on a laptop
- [x] Network tab shows zero requests after files are dropped

---

## Phase 4: launch

- Title, description and share image per tool page
- README: what it is, privacy promise and how to verify it (Network tab), how to add a rule
- CONTRIBUTING with a "new landmine" issue template: SQL, expected, actual, evidence link
- Service worker for offline use. Don't claim "works offline" until it is tested
- Phone check on every page

Launch after Phase 1 if you like. Phases 2 and 3 then become their own announcements.

## Not in v1

Accounts, backend, AI features, live database connections, other migration targets, payments, sponsor slots.

## Ask Jagadesh before or during Phase 0

1. Final name and domain, and repo name. **Answered:** DataEngTools, repo `jagadeshjamjala/dataengtools` (public), no custom domain yet, so base path `/dataengtools/`.
2. URLs for SQL Flow Diagram, SkillSpider, DE Anatomy. **Still open:** they show as "soon" cards until the URLs are given.
3. Can the SQL dialect skill's rules be reused as a source for Phase 1? **Answered:** yes, as a source. Every rule still needs a vendor-docs link before `verified: true`.

---

## Status and how to resume (updated 2026-12-14)

**Phases 0 to 9 are built, tested and deployed** (Radar: 27 profiles approved by Jagadesh; Phase 8 upgraded
Why Don't They Match? into the File Difference Investigator). Phase 9 added the Join Explosion Detective (`/lab/join-explosion/`). A security review (2026-12-12) hardened SQL names,
shell commands, regexes, the service worker and CI. Phase 10 added the Pipeline Error Translator (`/lab/error-translator/`, 45 errors).
Phase 11 added Databricks and BigQuery as Migration Landmines targets (shipped rules: Teradata 9/5/7, SQL Server 10/6/6 for
Snowflake/Databricks/BigQuery; the rest are listed as "Not landmines" or await a trial run).
Phase 12 added the Alternative Finder (`/radar/alternatives/`, 18 commercial tools).
Phase 13 added the Stack Builder (`/radar/stack/`).
Home page redesigned (layout A3, chosen by the owner 2026-12-13 from a canvas of options): moment sidebar, colored
icon rows with a true example per tool, "Your tools" row, light and dark.
Phase 14 added CSV Autopsy (`/lab/csv-autopsy/`, 20 checks, reader code for 5 readers, repair with quarantine).
Phase 15 added the Schema Drift Investigator (`/lab/schema-drift/`: DDL in 4 dialects, JSON Schema, CSV/JSON data; risk both ways, possible renames, validation and migration SQL).
Phase 16 added the Data Quality Detective (`/lab/data-quality/`: CSV, JSON and Parquet; column profiles with histograms; 22 of the 25 checks, the other 3 need a second file).
Phase 17 completed it: a baseline file (row count and distribution change), related files (orphan keys), a rule builder with a weighted score and coverage, failing-row downloads, and the rules as SQL, pandas, PySpark and dbt.
Phase 18 added the SQL Edge Case Generator (`/lab/sql-edge-cases/`: 25 risk categories in a DuckDB SELECT, each replayed on seeded data with one edge case in a locked-down in-browser DuckDB).
Phase 19 completed it: assertions (7 kinds) and a reference query decide "incorrect", editable base tables, shrinking a failure to its smallest data, and a reproducible .sql test.
Phase 20 added the Data Masking Studio (`/lab/data-masking/`, its own home section "I need to share data"): 14 methods from one keyed HMAC, mapping domains across files, conflicts checked before masking, verification after, and a Python script that reproduces the output.
Phase 21 (integration and QA): files loaded once open in any other tool from "Files in this tab" (memory only); repaired and masked outputs can be kept for other tools; the SQL tool takes files as tables; axe (WCAG 2.1 AA) on every page and tool, light and dark; empty and binary files tested.
Phase 21b closed it out: one shared findings format ("Findings (JSON)" in the five investigation tools) and a known-limitations page (`/limits/`).
**Next:** after the owner reviews Phase 21b, pick from "Later" (Tool Comparison dropped: the Alternative Finder covers it).

- Live site: https://jagadeshjamjala.github.io/dataengtools/
- Repo: https://github.com/jagadeshjamjala/dataengtools (branch `main`; every push runs tests and deploys)
- Local folder: `~/detools`
- To resume with Claude Code: open `~/detools` and say "Read CLAUDE.md and docs/PLAN.md, then <what you want>".
  `CLAUDE.md` holds the standing rules and code layout; this file holds the brief and its status.

### Commands

```sh
pnpm install
pnpm dev                 # local site (also copies the DuckDB engine into public/duckdb)
pnpm test                # 790 unit tests (Vitest)
pnpm build && pnpm e2e   # 76 browser tests on the built site (Playwright)
pnpm og                  # re-render share images after renaming a tool or changing a one-liner
```

### What each phase delivered

**Phase 0, hub.** Astro 7 + React islands, static on GitHub Pages. The paste box suggests tools with a reason
and never redirects. Clicking a suggestion opens the tool on the same page with the input handed over in memory.
Ctrl/Cmd+K palette (favorites and recents first), light/dark theme, a CSP generated by Astro's `security.csp`,
and a sitemap built from the registry. The name and URLs live only in `src/config.ts`.

**Phase 1, Migration Landmines.** A token-based engine (comments dropped, strings kept as tokens, so nothing fires
inside either) and DDL-aware confidence. 20 rules written; **19 verified and shipped**. Noisy rules (TD05/06/09,
MS03/04/06) collapse into one low-ranked grouped finding unless DDL or row-picking ORDER BY raises them.
Copy as Markdown contains no user SQL. Evidence links are in `src/tools/migration-landmines/rules/docs.ts`.

**Phase 2, Backfill Planner.** Calendar dates are integers (never Date or UTC), so DST can't move them. Day,
7-day and month chunks; the estimate is `ceil(chunks / parallel) * minutes`. Finish time is computed around a
blackout window in a chosen time zone, and the tool says so when no chunk can fit. It writes Airflow 2, Airflow 3
or dbt commands, rerun-safe delete+insert SQL, the checklist and warnings. Table and column names are restricted
to `[A-Za-z0-9_.$"]`. A pasted Airflow or dbt command pre-fills the form.

**Phase 3, Why Don't They Match?** DuckDB-Wasm 1.32.0 (single-threaded "eh" build), self-hosted along with a
vendored, SHA-256-pinned Parquet extension, so DuckDB's CDN is never used. CSV loads as all VARCHAR. The
comparison is pure TypeScript in a Web Worker. It reports duplicate keys, keys on one side only (with
trim/case/zero normalization) and the nine causes in order, and always shows Unexplained. No-export mode writes
profiling SQL. Measured: two 100,000-row CSVs in about 3 s; zero requests after files are dropped.

**Phase 4, launch.** Per-page title, description and share image (`public/og/`). A service worker
(`scripts/build-sw.mjs`) precaches the site; the mismatch tool caches the engine when it opens. **Offline use is
tested** (`e2e/offline.spec.ts`). Every sitemap page passes a 375px phone check. README, CONTRIBUTING, and a
"New landmine" issue form with a `landmine` label.

### Departures from the brief (deliberate, so not silent)

- `Rule.docs` is `string[]`, not `string`, so each rule cites evidence for both engines.
- Rule `detect()` hits may carry `input: 'ddl'` and `grouped: true` (for noise control).
- Playwright is pinned to **1.56.1** and the CI build job runs on **ubuntu-24.04**: newer Playwright builds don't support macOS 13.
- `astro check` needs TypeScript 6, which is pinned. Astro 7's `astro preview` runs in the background without a terminal, so `pnpm e2e` starts and stops it itself.
- Each tool sets `data-ready` on its root after hydration, and the browser tests wait for it. Without this the tests flaked on CI.
- Key suggestion falls back to nearly unique columns (at least 90% distinct, no NULLs) when no column is fully unique.

### Open items (need Jagadesh)

0. **Databricks trial runs** (docs are silent): TD03 default window frame, MS08 `concat` with a NULL argument, TD07 on Databricks/BigQuery. Run the rule's example; if it shows the difference, set `verified: true` in `rules/databricks.ts` / `rules/bigquery.ts`.
1. **URL for SQL Flow Diagram.** Set `href` and `status: 'live'` in `src/registry.ts`, and check its one-liner (a placeholder). SkillSpider and DE Anatomy are linked (2026-12-12).
2. **TD07 (UNION truncation) is unshipped.** Run `SELECT 'ab' UNION ALL SELECT 'abcdef';` on Snowflake; if it returns `abcdef`, set `verified: true` in `rules/teradata.ts`.
3. **Weaker evidence:** TD01/02/05/06 rely on Snowflake's Teradata migration docs, and TD04/08/10 on search excerpts of docs.teradata.com. Six docs.teradata.com links could not be loaded from this machine. MS07 is inferred from the RTRIMMED_LENGTH page.
4. **Airflow 2 `-e` and dbt `--event-time-end`** have undocumented end-date inclusivity. The UI states the assumption and says to dry-run first. Airflow 3 commands use `--reprocess-behavior completed`; confirm that default.

### Known limits (not done, or not tested)

- Only Chromium is tested; Safari and Firefox are untested.
- Behavior with files over 200 MB is untested (the tool only warns).
- Commands assume a daily Airflow schedule.
- The no-export SQL hasn't been run on a real warehouse.
- The blackout window is untested in time zones with 30-minute offsets.
- A click or keystroke in the first moment before a tool page has hydrated can be lost.

### Ideas for later (not in v1)

More source dialects (Oracle, from the dialect skill), a custom
domain (`config.site` / `config.base` plus a CNAME), and a fourth tool through the registry and one folder.

---

## Restructure: Lab + Radar (decided 2026-12-11)

Source: `DE_Tools_Lab_and_Radar_Strategy.pdf` (owner's strategy). Decisions:
**A1, no AI** (explanations come from templates; findings are plain data, so an opt-in AI layer can be added later
as its own phase); name stays **DataEngTools**; **Migration Landmines and Backfill Planner stay** in the Lab;
Radar starts from the PDF's 25 minus Floci (no URL), licenses verified against the actual LICENSE files, and
**each batch reviewed by Jagadesh before it publishes**. The standing rules (no AI calls, CSP) are unchanged.

Site: `/` home (paste box + both sections) · `/lab/` and `/lab/<id>/` tools · `/radar/` and `/radar/<id>/`
profiles · old `/tools/<id>/` URLs redirect.

### Phase 5: Lab + Radar shell (no new tools)
Done when:
- [x] Tools live at `/lab/<id>/`; every old `/tools/<id>/` URL lands on the new page
- [x] `/lab/` index lists the Lab tools by moment; header links to it
- [x] All existing browser tests pass at the new URLs; home passes phone, CSP and offline checks

### Phase 6: Radar v1 (10 profiles)
Typed profile files (`src/radar/profiles/<id>.ts`, validated at build by `src/radar/logic/validate.ts`; TS instead of YAML avoids a parser dependency): problem, replace/complement, use case, try first,
**when I wouldn't choose this**, difficulty, interfaces, execution, license (name, file link, OSI-approved, kind,
free edition, commercial features, restrictions), sources, last verified. Search (name, category, problem),
filters (difficulty, license kind, execution), "Suggest a tool" and "Report outdated info" forms, a stale badge
after 180 days. First 10: DuckDB, PostgreSQL, dlt, dbt Core, SQLMesh, Airflow, Dagster, Great Expectations, Kafka, Iceberg.
Done when:
- [x] A profile with a missing required field fails the build (tested)
- [x] Search and filters work by keyboard and on a 375px phone
- [x] Every license field links to the real license file; Jagadesh reviewed the batch (approved 2026-12-11)

### Phase 7: Radar to 25+, "I want to solve…", cross-links
Done when:
- [x] 25 or more verified profiles (reviewed in batches)
- [x] Each "I want to solve…" choice returns at least one profile
- [x] Each Lab tool lists at least 2 related Radar profiles; matching profiles link "Try it in the Lab"

### Phase 8: File Difference Investigator (upgrade of Why Don't They Match?)
JSON input (array, single object or NDJSON; nested lists of objects compared item by item, matched on an item id), type-mismatch findings, per-column distribution shift, and where a numeric
difference is concentrated (for example in duplicate keys). Renamed in the UI only: id and URL stay `mismatch`, so no redirect is needed.
Done when:
- [x] Fixture pairs for JSON, a type mismatch and a distribution shift each pass
- [x] 100,000 rows still under 10 s; zero requests after files are dropped

### Phase 9: Join Explosion Detective
Two inputs + join keys → rows before/after, relationship (1:1, 1:N, N:1, N:M), duplicate keys with fan-out,
unmatched rows per side, inflation of a chosen numeric column, grain mismatch in plain words; plus a no-files mode
that writes the checks as SQL.
Done when:
- [x] A fixture per relationship type; an inflated-revenue fixture reports the exact inflation
- [x] 100,000 × 10,000 rows in under 10 s

### Phase 10: Pipeline Error Translator (catalog, no AI)
Known errors (Airflow, Spark, Snowflake, Postgres, dbt, Python) as data files: pattern, plain meaning, likely
causes each with what would confirm it, diagnostic steps, fixed example, doc link.
Done when:
- [x] About 40 errors, each with a doc link and a test (45; links and #anchors checked 2026-12-12)
- [x] An unknown error gets an honest "not recognized" answer with the context that would help

### Phase 11: Migration Landmines targets Databricks and BigQuery (decided 2026-12-12)
Today the tool checks Teradata / SQL Server → Snowflake. Add a target choice: Snowflake, Databricks, BigQuery.
Each rule gets per-target behavior, example result and evidence; a rule ships for a target only when that
target's side is verified in vendor docs (or a trial run). Rules that don't apply to a target say so.
Done when:
- [x] Every shipped rule has verified behavior, an example and a docs link for each target it fires on
- [x] Fires / must-not-fire tests run per target; the acceptance query gives target-correct findings
- [x] The UI, Copy as Markdown and the paste-box suggestion name the chosen target (the paste box can't know the target yet, so it names all three)

### Phase 12: Alternative Finder (Radar, decided 2026-12-12)
"I use X: what else does the same job?" Pick a commercial or Radar tool; see Radar profiles that do at least one of
its jobs (the Radar's problems), ranked by jobs covered, then open source first. Each result shows its own
"replace or complement" text: doing the same job is never presented as a drop-in replacement.
Done when:
- [x] `/radar/alternatives/` with a tool picker (commercial tools in `src/radar/known.ts`, plus every profile), linked from `/radar/` and in the sitemap
- [x] Ranking is pure and tested; every listed tool has at least one alternative (tested)
- [x] The owner reviewed the commercial tools and the jobs mapped to them (approved 2026-12-12)

### Phase 13: Stack Builder (Radar, decided 2026-12-13)
Pick the jobs a pipeline needs (the Radar's problems) and get one Radar tool per job, preferring a tool that covers
several chosen jobs, then open source, then easier. Each pick can be swapped; filters: open source only, where it runs.
Done when:
- [x] `/radar/stack/` linked from `/radar/` and in the sitemap; each job shows the pick, its license and "when not"
- [x] Ranking is pure and tested; a job with no match says so (open source only: Version and roll back data has none, since lakeFS is source-available)
- [x] Copy as Markdown (tool names and licenses only); fits a 375px phone

## Investigation suite (owner's spec, decided 2026-12-13)
Source: the owner's "DataEngTools Implementation Specification" (5 tools). Adapted to this repo's rules:
no new libraries (own CSV scanner; DuckDB's `json_serialize_sql()` for SQL parse trees, to be checked in 1.32.0;
plain text boxes, not Monaco; invented name lists, not Faker; TS types, not Zod); the shared dataset registry lives in
memory for the open tab only (never browser storage); tools stay under `src/tools/<id>/logic/`. Findings carry a
status: confirmed (the input proves it), suspected ("check this", and why) or info (valid but worth knowing).
Files up to 50 MB (owner: desktop is the main use; above that the tool refuses and says why).
Masking Studio gets its own home section (owner: keep it separate).

### Phase 14: CSV Autopsy
Bytes → encoding/BOM/line endings → dialect → records with physical lines and byte offsets → the spec's 20 rules
(CSV-001…020) → reader code (pandas, Polars, PySpark, DuckDB, Python csv) → repair preview on request.
Done when:
- [x] Positive and negative fixtures for all 20 rules, plus valid quoted commas, multiline fields, escaped quotes,
      UTF-8 BOM, UTF-16, mixed endings, duplicate headers, empty and header-only files
- [x] No malformed-record finding for valid multiline records
- [x] Repairs only on request, every change counted; malformed records quarantined with reasons, never dropped
- [x] Exports: repaired CSV, quarantine CSV, report (Markdown) and findings (JSON) without cell values
- [x] Runs in a worker with progress and cancel; works on a 375px phone
- [x] Reader code run on test files with pandas 3.1.2, Polars 2.2.0, DuckDB 2.0.1 and Python csv (PySpark not run)

### Phase 15: Schema Drift Investigator
DDL and JSON Schema (and schema inferred from CSV/JSON) into one canonical model; recursive diff; risk per change
(the spec's table); probable renames are never assumed; without data, validation SQL instead of invented counts.

Done when:
- [x] DDL (PostgreSQL, Snowflake, BigQuery, Databricks meanings), JSON Schema and inferred CSV/JSON read into one model, nested fields compared recursively
- [x] Tests for narrowing, nullability, decimal precision and scale, reordered columns, nested changes and probable renames (never assumed)
- [x] Structural change, potential risk and confirmed loss kept apart; data checked against a declared schema gives counts and row numbers; without data, validation queries instead of invented counts
- [x] Migration statements only in documented forms per dialect, DESTRUCTIVE marked, never run; unknown types say "compatibility unknown"
- [x] Exports (Markdown, JSON, validation SQL, migration SQL) hold no data values; fits a 375px phone

### Phases 16–17: Data Quality Detective
16: profiling and the 25 checks (DQ-001…025), observations kept apart from rule failures, sampled results labelled.
17: baseline comparison, checks across related files, rule builder, weighted score with coverage, SQL/pandas/PySpark/dbt checks.

Phase 16 done when:
- [x] CSV, TSV, JSON, NDJSON and Parquet (self-hosted DuckDB) up to 50 MB; over 500,000 rows the first 500,000 are checked and labelled as a sample
- [x] Column profiles: type, empties and their forms, distinct, lengths, shapes, numeric stats and percentiles with a histogram (and a table view), date ranges and formats
- [x] DQ-001…025 with confirmed / check / info status, row numbers and examples on screen; DQ-016, 019, 020 listed as not evaluated with the reason
- [x] A fires and a stays-quiet test per evaluated rule; exports hold no cell values; zero network requests for a CSV; fits a 375px phone

Phase 17 done when:
- [x] Baseline: DQ-020 row count change and DQ-019 distribution change (PSI, empty share, new or missing categories), thresholds configurable; related files: DQ-016 orphan keys with rows
- [x] Rule builder (not empty, unique, range, allowed values, pattern, relationship) with weight and critical flag; score = 100 × Σ(w × pass) / Σ(evaluated w), coverage shown, critical failures always shown
- [x] Rules exported and imported as JSON (validated); failing rows downloadable; suggestions from keys and relations only
- [x] SQL, pandas, PySpark and dbt checks; pandas and DuckDB runs match the tool's counts (differences explained in the SQL comments)

### Phases 18–19: SQL Edge Case Generator
18: risk detection (SQL-001…025) on DuckDB-compatible SELECT/CTEs, seeded small datasets, run locally in a
terminable worker with external access off. 19: assertions, reference-query comparison, shrinking a failing dataset, export.
A query is called incorrect only when an explicit assertion or reference result is violated.

Phase 18 done when:
- [x] One SELECT (with CTEs) parsed by DuckDB itself (`json_serialize_sql`); anything else, or several statements, refused
- [x] Runs in its own DuckDB-Wasm with external access off and the configuration locked (json and icu extensions vendored and hash-pinned, loaded first); 5 s limit terminates the worker
- [x] SQL-001…025 detected with line numbers; each with an edit replayed on seeded base data (same seed, same data), base vs edge results shown as "changed" or "same", never "wrong"
- [x] Columns followed through CTEs and subqueries; types from DDL, else guessed from names and usage and listed
- [x] A fires and a stays-quiet test per category, run in real DuckDB-Wasm in Node; Markdown report without the query text; zero network requests after loading; fits a 375px phone

Phase 19 done when:
- [x] Assertions: row count, unique, not NULL, range, exists in a table (referential integrity), aggregate equals (a number or an input table's aggregate), custom SQL; each composed with the query and parsed as one SELECT before it runs
- [x] Reference query on the same data, compared with multiplicity and NULLs (EXCEPT ALL both ways); row order only when asked
- [x] "Incorrect" only when an assertion or the reference is broken, on the base data or an edge case
- [x] Editable base tables (NULL typed as NULL, add/delete rows); every edge case applied on top of them
- [x] Shrinking: the smallest base tables that pass while the same edge case still breaks them (the spec's NOT IN example shrinks to one customer and one NULL order)
- [x] Download a reproducible .sql test (tables, inserts, query, each check), run back in DuckDB in a test

### Phase 20: Data Masking Studio
Sensitive-column detection (shared with DQ-025), the spec's methods, mapping domains across files, HMAC-SHA-256 via
Web Crypto, key and mappings in memory only, verification report. Never claims anonymity or compliance.

Phase 20 done when:
- [x] Several CSV/JSON files; sensitive columns detected by name and values (shared with DQ-025) plus identifiers and free text, always for review
- [x] Methods: redact, partial, synthetic, deterministic token (collision-free per domain), HMAC-SHA-256, email, bucket, noise, date shift, month, shuffle, NULL, drop; all from HMAC(secret, purpose, domain, value) via Web Crypto
- [x] Mapping domains: equal originals in a domain map alike across files; relationships suggested (≥ 80% of values found in a unique key) and editable
- [x] Profiles (debugging, development, demo, analytics, maximum redaction, custom); 11 preservations; conflicts listed and masking blocked before processing
- [x] Verification: rows, NULLs, duplicates, keys, orphans, join counts, types, lengths, distributions, intervals, order, residual sensitivity: preserved / changed / failed / not evaluated
- [x] Exports: masked CSV/JSON, configuration without the secret, report without values, a Python 3.8+ script (standard library) that writes byte-identical files (tested on 3.11–3.13); fits a 375px phone; no requests

### Phase 21: integration and QA (spec sections 7 and 10)
Phase 21 done when:
- [x] Files chosen or dropped in a tool join "Files in this tab" (`src/lib/workspace.ts`): memory only, never stored, gone on reload; tick files and "Open in <tool>" for any tool that takes them (`accepts` in the registry: extensions, min/max count); the tool opens in place, Back/Forward restore the previous tool with its files
- [x] Transformation history: CSV Autopsy's repaired file and the masked files can be kept for other tools, each marked with what made it
- [x] SQL Edge Case Generator takes files as tables (name from the file, types from the values, first 1,000 rows); edge cases apply on top
- [x] Release checklist: axe-core WCAG 2.1 A/AA on every sitemap page and every tool after its example, light and dark (fixed: scrollable code blocks are focusable); empty and binary (NUL-byte) files get a message in every file tool; no request carries file content (tested)
- [x] (Phase 21b, 2026-12-14) Shared findings: `src/lib/findings.ts` holds the spec's `InvestigationFinding`; CSV Autopsy, Schema Drift, Data Quality, SQL Edge Cases and Data Masking each have `toFindings` and a "Findings (JSON)" download in that shape (`format: dataengtools.findings/1`, the tool's own summary alongside). `possibleCauses` / `potentialImpact` stay empty: the tools explain both together in `description`, and splitting them would be guesswork. No `preventionCode` yet. Every file is checked for the shape and for no cell values (tested)
- [x] (Phase 21b) Known-limitations page `/limits/` (footer link, sitemap, axe-checked)
- [x] (2026-12-14, tested with the owner's bad_orders.csv) Join Explosion sums the measure exactly (BigInt; a 21-digit value no longer hides the parts); SQL Edge Cases says which file column became text and why, and no longer types an impossible date (2026-02-30) as DATE

### Later (not in the MVP)
Oracle and PostgreSQL as Migration Landmines sources (owner: not now). Optional AI explanation layer (user's own key, findings only), CSV Health Check, Data Quality Rule Generator,
Tool Comparison, Experiments.

## Batch 2 (owner's brief `~/Downloads/BUILD-batch-2.md`, adopted 2026-12-20)
Home: a new moment "What's in this file?" holds JSON Flattener and Parquet Inspector; Incident Update Writer goes under
"My pipeline failed" (owner 2026-12-20). Three Lab tools, one per phase, each ending with its "Done when" list, a commit, and a stop for review.
The brief's full text is the spec; below is only how it fits this repo.

### Phase 22: JSON Flattener → SQL (`json-flattener`)
- Lossless parsing: reuse `parseValue` from `src/tools/mismatch/logic/json.ts` (keeps each number's source text, so
  9007199254740993 survives). It depends on `JSON.parse` source access (ES2025): Chromium has it; check Firefox/WebKit,
  and fall back to a regex pre-pass that marks integers above 2^53 where it is missing. Error line/column come from our own
  position scan, since browsers word `JSON.parse` errors differently.
- Self-check: the generated DuckDB SQL runs in real DuckDB-Wasm in Node (`tests/helpers/duckdbNode.ts`) on every fixture and
  must equal the JS preview. Snowflake, BigQuery and Databricks: snapshots, each pattern checked against vendor docs (link in a
  comment). Names through `src/lib/sqlName.ts`.
- Two-sibling-array cross product links to Join Explosion Detective.

Phase 22 done when (2026-12-20):
- [x] Fixtures pass: simple object, array of objects, NDJSON, array of scalars, nested array inside array, empty and missing arrays, mixed types, sparse field, keys with space/dot/quote, big integer 9007199254740993
- [x] Big integer unchanged in the preview and typed as text, not a number
- [x] Two sibling arrays exploded: cross-product warning with the right count (and an example record)
- [x] Generated DuckDB SQL returns the preview's rows for every fixture (no arrays / all exploded, outer and not, text and JSON column)
- [x] Snapshot tests for Snowflake, BigQuery and Databricks
- [x] Malformed JSON shows line and column, never a crash (also empty, binary and 100,000-deep input)
- [x] BigQuery syntax checked against Google's docs (2026-12-20; sources in `logic/sql.ts`). Not run in BigQuery. A key with " or \ inside has no documented escape: the SQL notes it when used
Departures: our own parser instead of JSON.parse + regex pre-pass (lossless in every browser, with line/column); Databricks
uses VARIANT (`variant_explode_outer`) rather than from_json ARRAY<STRING>; reserved-word aliases get a trailing `_` instead
of quotes; arrays not exploded are ticked by default as a JSON-text column, so no data is dropped silently.

### Phase 23: Parquet Inspector (`parquet-inspector`)
- Footer only: `File.slice` the last 8 bytes, then the metadata, read by our own small pure-TS Thrift footer reader
  (owner 2026-12-20; departs from the brief's DuckDB-first: instant, no 35 MB engine, testable in Node with a mocked
  `File.slice` log, no dependency). DuckDB-Wasm loads only for "Show sample rows".
- Fixtures need pyarrow (INT96, no statistics, nanosecond timestamps; DuckDB can't write those). Owner OK'd a throwaway venv
  (2026-12-20): commit the script in `scripts/` and the generated files, not the venv.
- Two files dropped: detection still suggests File Difference Investigator first.

Phase 23 done when (2026-12-20):
- [x] Fixtures generated by a committed script (pyarrow 26.0.1): snappy, zstd, uncompressed, INT96, nanosecond timestamp, nested struct/list/map, decimal, all-null column, no statistics, many tiny row groups, sorted vs unsorted, plus local timestamp, money as float, unsigned, an 800-column footer
- [x] Each finding has a fires and a must-not-fire test (a test fails if one is missing)
- [x] A 2 GB file (mocked): footer read in well under 2 s with at most 3 slices, never from the middle (slice log asserted)
- [x] Non-Parquet renamed .parquet: "This isn't a Parquet file (missing PAR1 marker)."; damaged footers (300 fuzzed) give a message, never a crash
- [x] No request after files are dropped (e2e)
Departures: own footer reader instead of DuckDB (owner's choice); no "Show sample rows" (would load the 35 MB engine
after a drop; optional in the brief); PQ09 lists every column whose row-group ranges overlap, marked "check this", since
the tool can't know which columns are filtered on; PQ02 needs 2+ row groups (one small group is already PQ01).

### Phase 24: Incident Update Writer (`incident-update`)
- Times: reuse the Intl-only zone code in `src/tools/backfill-planner/logic/zone.ts`; DST fixture 2026-03-08 America/New_York.
- State never stored; download/open `.json` round trip, validated on open (trust boundary).
- Slack paste check is manual (noted in the commit).

Phase 24 done when (2026-12-20):
- [x] Snapshot tests: each status × audience × channel (36) for one fixture incident, plus the brief's Slack example word for word
- [x] Missing "next update" blocks output for every status but Resolved, with a clear message
- [x] Times across the DST change (2026-03-08, America/New_York): 1:30 AM EST (06:30 UTC), 1:00 PM EDT (17:00 UTC); every time shows its zone and UTC
- [x] Jargon and blame checks: fires and must-not-fire tests ("partition" in an engineering update is fine; never inside other words)
- [ ] Slack output pasted into Slack: NOT checked by hand yet. Formatting follows Slack's mrkdwn rules, with &, < and > escaped
- [x] Download JSON → open → the same form and the same update (unit round trip and e2e)
Also: Resolved requires what was corrected, the data now correct, and whether anyone must rerun/refresh; blameless postmortem outline.

After all three (2026-12-20): README lists every Lab tool (six from earlier phases were missing); share images for the three
pages; /limits/ and CLAUDE.md sections for each; home "counts" come from the registry (nothing hard-coded). Nothing new
learned about DuckDB-Wasm: Parquet Inspector reads footers without it.

### After all three
Home counts, README list, share images (`pnpm og`), `/limits/`, a CLAUDE.md section per tool, 2+ Radar `related` profiles per
tool (tested), axe checks, and what was learned about Parquet loading.

## Batch 3: Practice (owner's brief `~/Downloads/BUILD-batch-3.md`, adopted 2026-12-25)
Two practice tools under a new home moment "I want to practise" (`practising`, after the tool groups). One phase per
session, each ending with its "Done when" list, a commit, and a stop for review. The brief's full text is the spec.

### Phase 25 (brief's Phase A): shared setup
- CLAUDE.md: practice progress (puzzle numbers, scenario IDs, guess results, streak dates) may be stored, never typed SQL; try/catch, works with storage blocked.
- Moment `practising` in the registry, with its color (`.m-practising`) and icon; hidden on Home until a tool uses it.
- Cause catalog `src/practice/causes.ts`: label + live tool id. "Schedule checker" doesn't exist, so TIMEZONE links to
  File Difference Investigator (the brief's alternative).

Phase 25 done when (2026-12-25):
- [x] CLAUDE.md updated and committed
- [x] Cause catalog exists with a test that every link points to a live registry tool or is empty (`tests/practice.test.ts`)

### Phase 26 (brief's Phase B): Daily Data Bug (`daily-data-bug`)
Phase 26 done when (2026-12-25):
- [x] All 10 puzzles pass the verification test: query → "got", fix → "expected", in DuckDB-Wasm (Node); the shown tables equal DuckDB's; 6 unique catalog options with the answer; no answer twice in a row (cycling included). The brief's numbers were all right
- [x] Puzzle number changes at local midnight: tested either side of midnight and across both 2027 DST changes (America/New_York)
- [x] Share text matches the format exactly (win, hint, loss) and never contains a cause ID, label or the title (unit + e2e)
- [x] Stats and streak survive reload (e2e checks the stored value); the page works with storage blocked (e2e)
- [x] Every puzzle at 375px: no sideways page scroll (tables scroll in their own box, queries wrap), all 10 checked in e2e
- [x] `CONTRIBUTING.md` links a "Submit a Data Bug" issue template (`.github/ISSUE_TEMPLATE/data-bug.yml`) with the Puzzle fields
Decisions and departures:
- Files are in launch order (brief's 1, 9, 2, 7, 4, 3, 6, 5, 8, 10), so "Data Bug #2" is the brief's #9 ("November ended early").
- `got`/`expected` are exact DuckDB output (AVG shows 10.0 and 4.0; text in quotes so 'Boston ' shows its space).
  Brief's #2 query got `ORDER BY c.name`, so the three expected rows have a fixed order.
- Extra optional fields: `testQuery`/`testFixedQuery` (SQL Server // for #4 as the brief says; DuckDB has no INITCAP, so
  #6's fix is checked with an equivalent), `note` (dialect notes, shown with the answer since #4's names the bug), `seeAlso`.
- #5 fix in DuckDB uses `timezone('America/New_York', created_at AT TIME ZONE 'UTC')`, independent of the session zone; the Snowflake form is in its note. No `sessionSetup` needed.
- Archive is a section of the tool page, not a separate page. Before launch day the page shows #1.
- No "Try an example" button: the day's puzzle is the example. "Copy your result" is the copy button.
- Launch date `config.dataBugLaunch` = 2026-12-26: set it to the day it goes live. 10 puzzles last 10 days, then replays.
### Phase 27 (brief's Phase C): Broken Warehouse Lab (`broken-warehouse`)
Phase 27 done when (2026-12-25):
- [x] Each scenario's reference query, run against its planted data, gives the expected result, and an obvious wrong query fails grading (both tested in DuckDB-Wasm in Node)
- [x] Scenario 3: fixing only one cause still fails: only the history join → "Your result has 4 rows; expected 5."; only the LEFT JOIN → "Row 'East' is off by …"
- [x] Brief numbers come from the data; a test recomputes Scenario 1's % from the generated TS data (17.3%)
- [x] Database builds in under 3 seconds (asserted in Chromium e2e on local runs, not on CI's slower runners, engine download included; ~0.3–0.4 s per build in Node); progress shown while loading
- [x] A runaway query (a triple cross join of orders) is stopped at 10 seconds and the lab rebuilds (e2e, three browsers)
- [x] Reset restores every table after `DROP TABLE orders` (e2e)
- [x] No requests while querying, submitting and checking; nothing typed is stored (e2e checks localStorage)
After both phases: Home's "I want to practise" group holds both tools, with today's Data Bug title; README section on
submitting a puzzle or scenario; `PRACTICE_BACKLOG.md`.
Decisions and departures:
- `plant(w, rng)` changes the generated TS data before loading (pure, testable), plus `views` SQL, instead of `plant(db)`.
- Expected results are computed once when the data is built; changing tables and then submitting compares with the
  original data (the limits page says to Reset first).
- Scenario 3: so the two problems nearly cancel (+1.4%), the ~80 customers with no dimension row are wholesale accounts
  that order 3× as often (with equal weights the movers' double counting outweighs them: about +11%).
- The follow-up `answer` is a list (Scenario 3 needs two). Scenario 2: 40 days planted (4 in November), all undercounted.
- SQL editor: a textarea (the repo has no editor component; adding one would be a new dependency).
- Reset and the 10-second stop start a fresh engine, which reloads its own files from the site (usually cached): the
  only requests after load. Noted on /limits/.

## Batch 4: Product review spec (owner's `~/Downloads/DataEngTools_Implementation_Spec.md`, adopted 2026-12-30)
Tickets DET-001…033. The spec's Phases 1–6 are Phases 28–33 here. Phase 0 (audit, no code changes) was reported
2026-12-30 and approved with Phase 1 on 2027-01-02; the owner took the recommended defaults for the open decisions.
Each ticket group: reproduce, failing test, fix, `pnpm test` / `build` / `e2e`, report, review before the next.

### Phase 28 (spec Phase 1): correctness and reliability
Order: (1) DET-001 + DET-002 + unquoted names in migrations, (2) DET-004 clicks before hydration, (3) DET-003 engine
progress, (4) DET-005 paste routing, (5) DET-006 dashboards job + DET-007 regression test.

Group 1 done when (2027-01-02):
- [x] DET-001 reproduced (RENAME and DROP + ADD printed together for `full_name` → `name` and the example's `customer_id` → `cust_id`); now a possible rename writes nothing until chosen, "renamed" gives only RENAME, "different columns" only DROP + ADD
- [x] Candidate renames decided one by one; undecided ones stay unresolved and are listed
- [x] Destructive statements commented out until acknowledged (in the copy and the download too)
- [x] DET-002 reproduced (`SET NOT NULL` and `ADD COLUMN … NOT NULL` printed directly); now NOT NULL only after a backfill the user typed, in every dialect; none given → commented manual plan; BigQuery says it can't
- [x] Preflight, changes and undo sections; header says the SQL was not run on the target
- [x] Found in Phase 0: `"Order"` was written bare; names now quoted per dialect as in the DDL (tested: reserved, quoted, case-only, odd names)
- [x] PostgreSQL output runs in order in DuckDB on a table with rows (tests)
