# DataEngTools

Browser tools for the problems data engineers hit every day. Static, free, no login.
The build brief, its "Done when" lists and the current status are in `docs/PLAN.md` (read its last section to
resume). Work one phase at a time, commit, then stop for review. The name and URLs live only in `src/config.ts`.

## Standing rules
- **User data never leaves the browser.** No backend, analytics on input, AI calls or third-party scripts. Enforced by the CSP (`connect-src 'self'`, set in `astro.config.ts`). Self-host fonts, WASM and workers.
- **Never put user input in a URL, localStorage or a log.** Only favorites, recents (tool IDs) and theme may be stored, via `src/lib/prefs.ts` (try/catch), plus practice progress (puzzle numbers, scenario IDs, guess results, streak dates; never the SQL a user typed), also in try/catch, and every page works with storage blocked.
- **Tool logic is pure TypeScript with no DOM access**, under `src/tools/<id>/logic/`, and has Vitest tests. UI only calls it.
- **Never overclaim.** A finding is "certain" only when the input proves it. Otherwise say "check this" and why.
- **Render user input as text**, never as HTML (no `dangerouslySetInnerHTML`, no `set:html` on input).
- Every tool has a "Try an example" button, a copy-result button, and works on a 375px phone.
- Keyboard accessible, visible focus, light and dark themes. Never use color alone to carry severity.
- Fixtures are invented (customers, orders). No employer or client SQL, names or data in this repo.
- No new dependency without stating why.
- Names in generated SQL go through `src/lib/sqlName.ts` (bare or fully "quoted" parts, no unbalanced quotes). Generated shell commands single-quote user names and refuse a leading `-`.
- GitHub Actions are pinned to commit SHAs; only the deploy job may write. `tests/security.test.ts` holds the attack regressions.

## Layout
- `src/config.ts` name, site/base, sister links · `src/registry.ts` the single list of tools
- `src/lib/detect.ts` paste-box detection (pure) · `src/lib/prefs.ts` stored prefs + ranking/search (pure parts tested)
- `src/components/` Home (layout A3: moment sidebar, paste box, "Your tools" from favorites/recents, one box per moment with icon rows (name, star, one-liner; the registry's `sample` is no longer shown, owner 2026-12-19); opens a tool in place with input in memory; moment colors are `.m-<moment>` classes in `styles.css` (light and dark values, no `light-dark()`: older Safari lacks it); icons in `Icon.tsx`), CommandPalette, ToolGroups (moment boxes, shared by Home and /lab/), ToolShell, ToolMount
- Shared findings (`src/lib/findings.ts`): the spec's `InvestigationFinding`. The five investigation tools map their findings with `toFindings` (in `logic/report.ts`, masking in `logic/export.ts`) and download them as "Findings (JSON)"; `tests/helpers/findings.ts` checks the shape. Evidence holds positions and counts, never cell values.
- Known limitations: `src/pages/limits.astro` (`/limits/`). Update it when a tool's limit changes.
- Workspace (`src/lib/workspace.ts`): files the user chose in this tab, in memory only, offered by ToolMount's "Files in this tab" to every tool whose registry `accepts` takes them; a tool opened from it gets them as `initialInput.files`. File inputs inside `[data-no-workspace]` (rule imports) are not captured.
- Practice (`src/practice/`, batch 3): `causes.ts` is the cause catalog shared by Daily Data Bug and Broken Warehouse Lab (label + live tool id, tested). Progress goes through `readPractice`/`writePractice` in `prefs.ts` and is validated on read. Home shows today's Data Bug title (lazy chunk, after hydration). Ideas: `PRACTICE_BACKLOG.md`.
- Site sections: Lab (`/lab/<id>/`, the tools; old `/tools/<id>/` URLs redirect via `astro.config.ts`) and Radar (open-source directory, Phase 6+). No AI in either (owner's decision A1).
- Adding a tool: one registry entry + `src/tools/<id>/ui.tsx` (default export, prop `initialInput`). Set `status: 'live'` to publish it. Tools hosted elsewhere set `href` and get no page.
- Never invent URLs for SQL Flow Diagram (still unknown): ask the owner. SkillSpider and DE Anatomy link out via `href`.

## Radar (src/radar)
- One typed file per tool in `profiles/<id>.ts` (id = file name). `index.ts` validates every profile on import (`logic/validate.ts`), so a bad profile fails the build. Search/filter/staleness are pure in `logic/search.ts`.
- License facts come from the project's actual license file; paid editions from the vendor's own page. Record both in `sources` and set `verified` to the check date. `osiApproved` only with kind permissive/copyleft. Never state an edition boundary you didn't read.
- New or changed profiles are reviewed by the owner before they are pushed.
- Alternative Finder (`/radar/alternatives/`): commercial tools live in `src/radar/known.ts`, mapped only to the Radar's problems (jobs), owner-reviewed. `logic/alternatives.ts` ranks profiles by jobs covered, then open source; results show each profile's own replace/complement text, never "replaces X".
- Stack Builder (`/radar/stack/`): `logic/stack.ts` ranks per job by chosen jobs covered, then open source, then difficulty; a job with no match says so.
- Lab ↔ Radar links live only in `registry.ts` (`related` on a tool, with a `why`); profile pages derive "Try it in the Lab" from it. Every live Lab tool needs 2+ related profiles and every problem chip 1+ profile (tested).

## Join Explosion Detective (src/tools/join-explosion)
- `logic/analyze.ts` is pure and exact: rows after = Σ left×right per key; NULL keys never match (kept by LEFT, dropped by INNER). Relationship is judged on keys that actually match. Measure is from the left table: after = before + duplicates + (INNER) unmatched, summed exactly in BigInt units (`logic/decimal.ts`) and returned as decimal strings; non-numbers and exponents past ±40 count as 0.
- Reuses the mismatch tool's engine (`../mismatch/engine`), types and fixtures helpers; no worker (analysis is a single hash pass).

## Pipeline Error Translator (src/tools/error-translator)
- The catalog is data: one file per system in `catalog/` (Airflow, dbt, Spark, Snowflake, PostgreSQL, Python), joined in `catalog/index.ts`. Order matters: on a tie earlier entries rank first, so Python (often the wrapper) is last; `generic: true` entries (e.g. "return code 1") always rank last.
- `logic/translate.ts` is pure. No match → "Not recognized" with the detected system and the error line to search for; it never guesses. Copy as Markdown holds the explanation only, never the pasted log.
- Adding an error: an entry with an invented `example`, a vendor docs link (check the page and its #anchor), and bounded patterns (`{1,200}`, never bare `.*`). `tests/error-translator.test.ts` checks every example ranks first and times hostile input.

## Migration Landmines (src/tools/migration-landmines)
- `logic/tokenize.ts` drops comments and keeps strings as tokens, so rules match tokens and never fire inside a comment or string. `logic/ctx.ts` classifies operands (int/dec/str) using DDL from `logic/ddl.ts`.
- Rules live in `rules/teradata.ts` and `rules/sqlserver.ts` (shared detectors in `rules/detectors.ts`, evidence URLs in `rules/docs.ts`). Each rule has a side per target (Snowflake inline; Databricks and BigQuery shared in `rules/databricks.ts` / `rules/bigquery.ts`): `Differs` ships only with `verified: true` (that target's vendor docs or a trial run); `Same` (behaves like the source, or fails loudly) is listed as "Not landmines" with its docs. Detector `why` text says `{target}`, never a vendor name.
- Noisy rules return `grouped: true` hits, which `logic/analyze.ts` collapses into one low-ranked finding.
- Adding a rule: add it to the rule table plus fires / must-not-fire cases in `tests/landmines.test.ts` (the comment/string checks are generated).

## CSV Autopsy (src/tools/csv-autopsy)
- Pure TS, no DuckDB: `logic/decode.ts` (BOM, UTF-8 / UTF-16 / Windows-1252, bad-byte offsets) → `logic/scan.ts` (quote-aware records with physical lines; never splits on commas or newlines alone) → `logic/analyze.ts` (the 20 checks CSV-001…020 in one pass; texts in `logic/rules.ts`). Runs in `autopsy.worker.ts`; Cancel terminates the worker. Files over 50 MB are refused (owner's limit).
- Findings are confirmed (the file proves it), suspected (check) or info (valid, worth knowing). Evidence `raw`/`note` hold cell values: on screen only; the Markdown/JSON exports (`logic/report.ts`) never include them (tested).
- `logic/repair.ts` changes only what the user ticks, counts every change, and quarantines records with the wrong field count or broken quotes (never drops them). Dates are never rewritten.
- `logic/readers.ts` writes pandas / Polars / PySpark / DuckDB / Python csv code. The first four except PySpark were run on test files (versions in the file header); re-run them when changing an option.
- Adding a check: a rule in `rules.ts`, the logic in `analyze.ts`, and fires / stays-quiet cases in `tests/csv-autopsy.test.ts` (a test fails if a rule has no case).

## Schema Drift Investigator (src/tools/schema-drift)
- Every source becomes one model (`logic/model.ts`): DDL via `logic/ddl.ts` (reuses the Landmines tokenizer; STRUCT/ARRAY/MAP nested; a type name means what the chosen dialect says: Snowflake INT = NUMBER(38,0), BigQuery INT = INT64, plain TIMESTAMP zoned in BigQuery/Databricks only), JSON Schema via `logic/jsonschema.ts` (local $refs), data via `logic/infer.ts` (reuses the CSV Autopsy scanner and the mismatch JSON reader; a sample never proves NOT NULL).
- `logic/diff.ts` matches fields by path (case-insensitive), rates each change (high/medium/low/depends) and both directions: old reader on new data, new schema on old data. Renames are only "possible" (name, type, position, shared values) and both the removal and the addition stay listed. When exactly one side is data, its values are checked against the declared side instead of comparing types (confirmed counts with row numbers).
- Without data it never counts rows: `logic/sql.ts` writes COUNT(*) validation queries (run in DuckDB 2026-12-13; the PostgreSQL cast check needs 16+) and migration statements only in forms each vendor documents (checked 2026-12-13); anything else is a comment saying what to do. Nothing is ever run.
- Migration is one plan (DET-001/002, 2027-01-02): preflight (the validation queries), changes, what can be undone. A possible rename writes nothing until the user picks rename or drop-and-add (`MigrationOptions.renames`); never both. DESTRUCTIVE statements (DROP COLUMN, lossy type changes) stay commented out (`held`) until acknowledged. NOT NULL is never enforced without a backfill expression from the user (one expression, `backfillProblem`); without one it is a commented manual plan. Names go through `columnSql`: quoted in the output when quoted in the DDL (`Field.quoted`), bare when bare; a bare reserved or odd name (from data or JSON Schema) is left for the user. The PostgreSQL output is run in DuckDB in tests as a syntax check; no target was run, and the script says so.

## Data Quality Detective (src/tools/data-quality)
- `logic/load.ts` reads CSV (CSV Autopsy scanner; wrong field counts skipped and counted) and JSON/NDJSON (mismatch reader), first 500,000 rows (the report says when it sampled). Parquet goes through the mismatch DuckDB engine, loaded only when a Parquet file is chosen. `dq.worker.ts` holds the main file, an optional baseline and related files, and re-runs on rule changes; Cancel terminates it.
- `logic/profile.ts` profiles columns; `logic/checks.ts` holds the 25 rules (DQ-001…025). `logic/compare.ts` does the three that need a second file: DQ-016 (same-named ID columns that are unique in a related file), DQ-019 (PSI over baseline deciles or categories, empty-share shift, new categories; ID columns skipped) and DQ-020 (row count change). Without the file they are "not evaluated" with the reason. `logic/sensitive.ts` (name + value patterns, Luhn) is meant for the masking tool too.
- Findings are observations; `logic/rules.ts` holds the user's rules (not_null, unique, range, allowed, pattern, relationship), which are failures. Empty values pass every rule but not_null (as in dbt). Score = 100 × Σ(weight × passing share) / Σ(evaluated weights); rules that can't run are excluded and shown as coverage; critical failures always shown. Rules live in memory only; JSON import is validated (trust boundary). Suggestions come from keys and relations, never from values.
- `logic/codegen.ts` writes SQL (DuckDB; names via sqlName, unsafe names skipped and not printed), pandas, PySpark and dbt (`data_tests` with `arguments:`, dbt 1.10.5+; range via dbt_utils.accepted_range). pandas and DuckDB output were run on the example 2026-12-13; PySpark was not.
- Examples, top values and failing rows are on screen or in the user's own failed-rows download only; `logic/report.ts` exports column names, counts, row numbers and rules, never cell values (tested).
- Adding a check: a rule in `RULES`, its logic, and a fires / stays-quiet case in `tests/data-quality.test.ts` (a test fails if a rule has none).

## SQL Edge Case Generator (src/tools/sql-edge-cases)
- DuckDB parses the query (`json_serialize_sql`, json extension): only one SELECT/CTE statement passes, checked again on the wrapped text that runs. No keyword blacklist. `engine.ts` is its own DuckDB-Wasm (not the mismatch one): json and icu loaded from this site, then `LOCKDOWN` (external access off, configuration locked); 5 s limit terminates the worker.
- `logic/model.ts` resolves columns to base tables (through CTEs/subqueries via `derived`), key classes (union-find over equalities), literal pools and types (DDL > query > name > VARCHAR). `logic/data.ts` makes 4 seeded rows per table (same seed, same data). `logic/detect.ts` finds SQL-001…025 (`logic/rules.ts`); each risk may carry one edit, which `logic/investigate.ts` replays on a copy and compares as a multiset.
- A changed result is "changed", never "wrong". Only `logic/assert.ts` assertions (each a SELECT over the CTE `result` that returns the breaking rows, parsed as one SELECT before it runs) or a reference query (EXCEPT ALL both ways) can make it "incorrect" (`broken`).
- Edited base tables (`Options.data`) replace generated ones with the same columns; edge cases apply on top. `shrink` removes base rows only while the base passes and the same edge case still breaks it, so the edge case stays the cause.
- The Markdown report holds rules, names, assertions and row counts, never the query text. The .sql download (`logic/export.ts`) is the user's own test and holds the query.
- Files as tables (`logic/files.ts`): a column is typed only when every value fits (DATE/TIMESTAMP must be real days); otherwise VARCHAR, and `textColumnNotes` names the type it nearly had, the count and the first blocking value (on screen only).
- Tests run the real DuckDB-Wasm in Node (`tests/helpers/duckdbNode.ts`, extensions served from a child process). Adding a category: a rule, its detector, and a fires / stays-quiet pair in `tests/sql-edge-cases.test.ts` (a test fails if a rule has none).

## Data Masking Studio (src/tools/data-masking)
- Home section "sharing" (owner: its own moment). Every masked value comes from `logic/keyed.ts`: HMAC-SHA-256(secret, purpose \x1f domain \x1f value) through Web Crypto, so output is deterministic per secret and consistent across files within a mapping domain. The secret and mappings live only in memory (worker + React state); never in config, report, filenames or errors (the worker sends fixed error texts).
- `logic/methods.ts` holds the methods, their properties (`PROPS`) and the profiles; `logic/plan.ts` suggests a config (domains = column name, `dates` for dates, per file for generic names; relationships from value overlap) and lists `conflicts` with the chosen preservations, which block masking. `logic/mask.ts` masks; `logic/verify.ts` measures (counts only, never values). Files over the row limit are refused, never masked in part; skipped malformed rows fail the row check.
- `logic/python.ts` must stay byte-for-byte equal to `mask.ts`: `tests/data-masking.test.ts` runs the script with python3 (3.8+, skipped if absent; checked on 3.11–3.13) and compares the files. Change both together.

## JSON Flattener (src/tools/json-flattener)
- `logic/json.ts` is its own small parser, not JSON.parse: numbers keep their source text (9007199254740993 survives in every browser), errors give line and column, and a sample can stop early. Objects are Maps, numbers `{ num }`, so records cross to the worker intact. Also used by `src/lib/detect.ts` (paste that parses as a whole).
- `logic/infer.ts` builds one node per path (types, presence, nulls, 3 examples, array lengths) from the first 1,000 records; flags mixed / sparse (< 5%) / big integer / key needing quotes / deeper than 10 (kept as JSON text). Mixed types and big integers are typed text, never cast.
- `logic/flatten.ts` turns the ticked leaves and exploded arrays into a Plan; sibling exploded arrays multiply (cross product, warned with the count). Empty or missing arrays keep the row when "outer" is on. Aliases are snake_case from the path, de-duplicated, and a reserved word gets a trailing `_` (no quoting needed in any dialect).
- `logic/sql.ts` renders the Plan per dialect; doc links and what was checked are in its header comment. The DuckDB SQL is run on every fixture in `tests/json-flattener.test.ts` and must return the preview's rows (text and JSON column, outer and not). Snowflake, Databricks and BigQuery are snapshots, checked against their docs (BigQuery 2026-12-20; a " or \ inside a quoted BigQuery key has no documented escape, so the SQL notes it). Databricks uses VARIANT (`variant_explode_outer`, Runtime 15.4 LTS+) because the docs don't say `from_json(…, 'ARRAY<STRING>')` keeps objects as JSON text.
- Limits in `logic/limits.ts` (1,000 records, files over 100 MB sampled to 16 MB, tree collapsed above 500 paths). Files are read in `flatten.worker.ts`; pasted text on the page.

## Parquet Inspector (src/tools/parquet-inspector)
- Footer only, no DuckDB (owner 2026-12-20): `logic/footer.ts` reads the first 4 bytes and the last 64 KB (one more slice if the footer is bigger), checks PAR1, and decodes FileMetaData with `logic/thrift.ts` (Thrift compact protocol, bounds-checked; any decoding failure is `NotParquet`). Legacy converted types are normalized into logical types there.
- `logic/inspect.ts`: schema tree, per-column totals and statistics as readable values (`statValue`), findings PQ01–PQ12 with thresholds in `THRESHOLDS` (guidance), and drift across files. `logic/ddl.ts`: CREATE TABLE per warehouse; lossy or widened types get a comment; unsafe column names are skipped and never printed.
- Fixtures are written by `scripts/parquet-fixtures.py` (pyarrow, run from a throwaway venv; the files and `fixtures/example.ts` are committed). Adding a finding: its logic in `findings()`, and a fires / stays-quiet pair in `CASES` in `tests/parquet-inspector.test.ts` (a test fails if a finding has none). The DuckDB DDL is run in DuckDB in tests.
- No sample rows: reading rows would load the 35 MB engine after a file is dropped (the brief made it optional).

## Incident Update Writer (src/tools/incident-update)
- No AI, templates and rules: `logic/render.ts` builds one update per audience (leadership, business, engineering) as labelled lines and formats it per channel (Slack mrkdwn with &, <, > escaped; email with subject; plain). `problems()` in `logic/incident.ts` blocks output: no "next update" unless Resolved; Resolved needs what was corrected, the range now correct and whether to rerun/refresh. With no ETA it only says "Next update by".
- Times are wall-clock datetime-local values in the incident's zone, through the Backfill Planner's Intl-only `zone.ts`; `formatTime` always shows the zone and UTC (DST fixture: 2026-03-08 America/New_York).
- `logic/checks.ts`: jargon (leadership and business only, whole words) and blame (every audience), only on fields that audience's update shows. Hints, never blocking.
- State is user content: never stored. `logic/file.ts` downloads/opens `dataengtools.incident/1` JSON; opening validates every field and size (trust boundary). Round trip is tested lossless.

## Backfill Planner (src/tools/backfill-planner)
- Dates are integers (days since epoch) in `logic/dates.ts`: never Date objects or UTC, so DST can't move them. Only the blackout window uses a time zone (`logic/zone.ts`, Intl only).
- Command syntax and end-date inclusivity are checked against the docs linked in `logic/plan.ts`. Airflow 2 and dbt don't document end inclusivity: the UI says what is assumed.

## File Difference Investigator (src/tools/mismatch; formerly "Why Don't They Match?", id and URL unchanged)
- `logic/compare.ts` is pure: tables are columnar text (`Cell[][]`). Causes are tested in the brief's order; the first that makes a pair equal claims it; the rest is always shown as Unexplained.
- `engine.ts` (dynamically imported) loads DuckDB-Wasm 1.32.0 ("eh", single-threaded) from `public/duckdb/`, copied at build by `scripts/copy-duckdb.mjs` with the vendored, hash-pinned Parquet, json and icu extensions (`vendor/duckdb-extensions/`). Never fetch extensions from DuckDB's CDN. Bump the package and the extension together.
- JSON (array, single object, or NDJSON) is parsed in TS (`logic/json.ts`, keeps number source text). Columns holding lists of objects are compared item by item (`logic/nested.ts`): child tables keyed by parent key + an item key (ID-like field unique per parent, else list position `#`), compared recursively (2 levels) into `Report.nested`. `logic/profile.ts` infers types (number/date/boolean/text) and profiles columns; shifts are "check this", never causes. `Report.totals` splits a numeric total's A − B into keys only in A/B, duplicate keys, each cause and unexplained, and the parts must sum to the difference (tested).
- The engine, the Parquet extension and `compare.worker.ts` all load when the tool opens, so nothing is fetched after files are dropped.

## Daily Data Bug (src/tools/daily-data-bug)
- Puzzles are `src/practice/puzzles/NNN.json` in launch order (file number = id = Data Bug number before cycling). `logic/puzzles.ts` loads them and reads the shown tables out of `setupSql` (CREATE TABLE / INSERT … VALUES only).
- `got`/`expected` are written as DuckDB prints them: one row per line, cells joined by " | ", text in single quotes. `tests/daily-data-bug.test.ts` runs every puzzle in DuckDB-Wasm (Node) and must reproduce both exactly, plus the shown tables. A puzzle in another dialect carries `testQuery`/`testFixedQuery` (DuckDB variants) and says so in its `note`. Results must not depend on the session time zone (it is the machine's in tests).
- `logic/daily.ts`: number = local calendar days since `config.dataBugLaunch` + 1 (never below 1; DST-safe, tested in America/New_York); cycles with "replay". `logic/game.ts`: guesses, share text (squares only, never the cause), stats over plays made on their own day; stored progress (`det:databug`: cause IDs, hint, daily flag) is validated on read.
- The page renders the puzzle only after hydration (the date is the visitor's). Notes that would give the answer away show with the answer.
- Adding a puzzle: the next NNN.json (id = number), 6 catalog causes, no answer equal to the previous or next puzzle's. Contributors use the "Submit a Data Bug" issue template.

## Broken Warehouse Lab (src/tools/broken-warehouse, src/practice/lab)
- `generate.ts`: seeded mulberry32 → Northwind Coffee Supply (invented), 2026, UTC (times as epoch ms, amounts as cents): 2,000 customers, customer_dim with 300 movers (two rows) = 2,300, 20,000 orders (80 wholesale accounts order 3× as often), ~21,000 payments; `daily_order_counts` is derived after planting (built 02:00 UTC next day from orders ingested by then). Same seed, same tables (hash tested).
- A scenario (`scenarios/<id>.ts`) = seed + `plant(w, rng)` on the TS data (not on the DB) + `views` SQL + `facts` (single-value queries put into the brief, so its numbers always match the data) + answer (`value` / `resultSet`, reference SQL, tolerance) + follow-up causes (all of `answer` must be picked).
- `lab.ts` `build()` loads CSV text through a registered file and `read_csv` **before** the lockdown, then computes facts and the expected result once. Grading (`grade.ts`) compares the user's result with that stored result: rows by first-column key when unique (else multiset), numbers within tolerance; messages say what differs ("4 rows; expected 5", "Row 'East' is off by …"), a single value only "too high/low".
- `runUser`: one SELECT (json_serialize_sql) goes through a temp table for the first 1,000 rows and the count; any other statement just runs. `engine.ts`: own DuckDB-Wasm instance; a query past 10 s terminates it and the UI rebuilds from the seed; Reset = a fresh instance. The SQL typed is never stored (`det:lab` holds scenario ID → solved / gave-up).
- Tests: `tests/warehouse-lab.test.ts` builds each scenario in a separate Node instance (`labDb()` in the helper, locked after the build): reference passes, an obvious wrong query fails, Scenario 3 half-fixes fail with their messages, Scenario 1's % is recomputed in TS. Adding a scenario: a file, add it to `scenarios/index.ts`, and a wrong-query case.

## Commands
`pnpm dev` · `pnpm test` (Vitest) · `pnpm build` (astro check + build) · `pnpm e2e` (Playwright on the built site, under the base path; build first; includes axe WCAG 2.1 AA checks in `e2e/a11y.spec.ts` via @axe-core/playwright).
- Playwright is pinned to 1.56.1: newer Chromium builds don't support macOS 13, which the owner runs.
- Astro 7 `astro preview` detaches without a TTY, so `pnpm e2e` starts/stops it itself.
- `astro check` needs TypeScript 6 (pinned).
