# Practice backlog

Ideas for the "I want to practise" section, after Daily Data Bug and Broken Warehouse Lab. Not scheduled.

- **3 AM Pager (incident simulator):** a pipeline fails overnight; read logs and lineage, find the cause, decide what to
  rerun, and write the update (reuses Pipeline Error Translator's catalog and Incident Update Writer).
- **Migration drills:** short exercises built from Migration Landmines rules: predict what Snowflake, Databricks or
  BigQuery returns for a Teradata or SQL Server query, then see the rule and its vendor docs.
- **SQL code review:** a pull request with a query change; spot the bug before it merges (fan-out, NULL handling,
  date boundaries), checked with the SQL Edge Case Generator's engine.
- **Modeling kata:** given a business question and raw tables, choose the grain, keys and SCD type; graded on the
  questions the model must answer correctly.
- More Data Bugs: 10 last 10 days, then they replay. Add puzzles faster than that.
- More warehouse scenarios: duplicate loads (DUP_LOAD), time zone day boundaries (TIMEZONE), text variants in a
  dimension (TEXT_VARIANTS).
