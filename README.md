# DataEngTools

Discover. Understand. Build. Practical tools for the problems data engineers hit every day. No login, no upload.

**DE Tools Lab** has small tools for real engineering problems. **[DE Tools Radar](https://jagadeshjamjala.github.io/dataengtools/radar/)** is a curated guide to open-source tools: what each solves, when not to choose it, and its real license (checked against the license file, with free tiers kept separate from open source).

**https://jagadeshjamjala.github.io/dataengtools/**

| Lab tool | What it does |
|---|---|
| [Migration Landmines](https://jagadeshjamjala.github.io/dataengtools/lab/migration-landmines/) | Finds Teradata or SQL Server SQL that will run fine on Snowflake and return a different answer. Each finding says what each engine does, shows a tiny example, a fix, and the vendor docs behind it. |
| [Join Explosion Detective](https://jagadeshjamjala.github.io/dataengtools/lab/join-explosion/) | Give it the two tables and the join keys. It tells you exactly how many rows the join adds or drops, the relationship (1:1, 1:N, N:1, N:M), which keys fan out, why the right table repeats keys (history, exact duplicates), and how much a total like revenue is inflated. Also writes the same checks as SQL. |
| [Backfill Planner](https://jagadeshjamjala.github.io/dataengtools/lab/backfill-planner/) | Chunks a date range, estimates the duration and finish time (around a blackout window), and writes Airflow 2, Airflow 3, dbt or rerun-safe SQL for each chunk. |
| [File Difference Investigator](https://jagadeshjamjala.github.io/dataengtools/lab/mismatch/) | Compares two CSV, Parquet or JSON files and explains why rows differ: spaces, NULL vs blank, case, leading zeros, date formats, time zones, rounding, truncation, sign or scale. It also reports type mismatches, shifts in NULL rates and averages, and exactly where a numeric total's difference comes from. What it can't explain, it says so. |
| [Pipeline Error Translator](https://jagadeshjamjala.github.io/dataengtools/lab/error-translator/) | Paste an error or log from Airflow, dbt, Spark, Snowflake, PostgreSQL or Python. It explains what it means, the likely causes and how to confirm each, with the vendor docs. If it doesn't know the error, it says so. |
| [CSV Autopsy](https://jagadeshjamjala.github.io/dataengtools/lab/csv-autopsy/) | Finds why a CSV breaks readers: encoding, quoting, delimiters, ragged rows, mixed types and 20 checks in all. Repairs only what you tick (bad records quarantined, never dropped) and writes reader code for pandas, Polars, PySpark, DuckDB and Python. |
| [Schema Drift Investigator](https://jagadeshjamjala.github.io/dataengtools/lab/schema-drift/) | Compares two schemas (DDL, JSON Schema or data) and rates each change for both directions: old readers on new data, and the new schema on old data. Writes validation and migration SQL. |
| [Data Quality Detective](https://jagadeshjamjala.github.io/dataengtools/lab/data-quality/) | Profiles a CSV, JSON or Parquet file with 25 checks, compares it with a baseline and related files, and turns your rules into a weighted score and into SQL, pandas, PySpark or dbt tests. |
| [SQL Edge Case Generator](https://jagadeshjamjala.github.io/dataengtools/lab/sql-edge-cases/) | Runs your SELECT on generated data with one edge case at a time (NULLs, duplicates, empty tables, ties…) in an in-browser DuckDB, and shows which ones change the result. Assertions and a reference query decide what is actually wrong. |
| [Data Masking Studio](https://jagadeshjamjala.github.io/dataengtools/lab/data-masking/) | Masks CSV and JSON files consistently across files with a keyed HMAC, keeping the keys, joins and shapes you need, then verifies the result and writes a Python script that reproduces it. |
| [JSON Flattener](https://jagadeshjamjala.github.io/dataengtools/lab/json-flattener/) | Paste JSON or NDJSON, or drop a file. It shows every path with its types, presence and examples, lets you explode arrays (warning when two together make a cross product), previews the flat rows and writes the SELECT and CREATE TABLE AS for Snowflake, BigQuery, Databricks or DuckDB. Big integers keep every digit. |
| [Parquet Inspector](https://jagadeshjamjala.github.io/dataengtools/lab/parquet-inspector/) | Drop Parquet files. It reads only the footer (a 10 GB file opens instantly) and shows rows, row groups, codecs and the writer; the schema with logical types; which columns make the file big; min/max and nulls per column; key-value metadata; and CREATE TABLE for four warehouses. Twelve findings (small files and row groups, missing statistics, INT96, nanoseconds, poor pruning, money as float…), and schema drift across several files. |
| [Incident Update Writer](https://jagadeshjamjala.github.io/dataengtools/lab/incident-update/) | Fill in a short form about a data incident and get the update three ways (leadership, business users, engineering) for Slack, email or plain text. Every time shows your zone and UTC, an update can't go out without "next update by", jargon and blame wording get hints, a Resolved update must say what's fixed and whether anyone has to refresh, and it writes a blameless postmortem outline. No AI; nothing stored (download the incident to continue later). |
| [Daily Data Bug](https://jagadeshjamjala.github.io/dataengtools/lab/daily-data-bug/) | One broken query a day: a short story, the query, its tables, what it returned and what it should have. Three guesses to name the bug, an optional hint, then the explanation, the fix and the real tool for it. Every puzzle is run in DuckDB in the tests. Stats and streaks stay in your browser. Want to add one? See [CONTRIBUTING.md](CONTRIBUTING.md). |
| [Broken Warehouse Lab](https://jagadeshjamjala.github.io/dataengtools/lab/broken-warehouse/) | A small invented warehouse (customers, an SCD type 2 customer_dim, 20,000 orders, payments, a nightly snapshot) built in your browser from a seed, with a problem planted in it. Read the stakeholder's message, explore with SQL in DuckDB, submit your answer and name the cause. Three hints, Reset, and Give up; a runaway query stops after 10 seconds. Only which scenarios you solved is stored, never your SQL. |

Paste SQL, a command, or drop two files on the home page and it suggests the right tool.

## Practice: submit a puzzle or a scenario

- **A Data Bug:** open a [Submit a Data Bug](https://github.com/jagadeshjamjala/dataengtools/issues/new?template=data-bug.yml)
  issue. Each puzzle is a JSON file in `src/practice/puzzles/`, and the tests run it in DuckDB: the query must return
  exactly what the puzzle says it returned, and the fix exactly what it should.
- **A Broken Warehouse scenario:** [suggest it](https://github.com/jagadeshjamjala/dataengtools/issues/new?title=Lab%20scenario%3A%20)
  with the stakeholder's message, what is planted in the data, what to submit, and the reference query. A scenario is
  a file in `src/practice/lab/scenarios/`; its reference must pass and an obvious wrong query must fail (tested).
- Invented data only: never employer or client SQL, names or data.

## Privacy

Your SQL and files never leave your browser. There is no backend, no analytics on what you paste, no AI calls and
no third-party scripts. A Content Security Policy (`connect-src 'self'`) blocks the page's scripts from connecting
to any other site. Pasted input is never put in a URL, in storage or in a log; only favorite tools,
recently used tools, your theme and practice progress (Daily Data Bug numbers and the causes you picked; which lab scenarios you solved) are stored, never the SQL you type.

**Check it yourself:** open your browser's developer tools, go to the **Network** tab, then paste SQL or drop files.
Nothing is sent. (File Difference Investigator loads its file engine from this site when the tool opens, before you choose
any files; after that the Network tab stays empty.)

## Offline

After one visit while online, the home page and every tool work offline (tested in `e2e/offline.spec.ts`).

## Develop

```sh
pnpm install
pnpm dev                 # local site
pnpm test                # unit tests (Vitest)
pnpm build && pnpm e2e   # browser tests on the built site (Playwright)
pnpm og                  # re-render share images after renaming a tool
```

Tool logic is pure TypeScript under `src/tools/<id>/logic/` with tests in `tests/`. See [CLAUDE.md](CLAUDE.md)
for the layout and the rules every change follows.

## Add a landmine rule

1. Confirm the behavior on both sides in vendor docs (or by running the example on a Snowflake trial).
2. Add the rule to `src/tools/migration-landmines/rules/teradata.ts` or `sqlserver.ts`: what each engine does, a
   tiny example with both results, the fix, the evidence links in `rules/docs.ts`, and a `detect` function that
   matches tokens (shared detectors are in `rules/detectors.ts`). Set `verified: true` only with evidence.
3. Add a case that must fire and one that must not to `tests/landmines.test.ts`. The comment and string checks are
   generated for you.

Found SQL that migrated silently wrong and isn't caught? [Report a landmine](https://github.com/jagadeshjamjala/dataengtools/issues/new?template=new-landmine.yml).
More in [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT
