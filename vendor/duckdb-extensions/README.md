Official DuckDB extension binaries, vendored so the site never fetches from DuckDB's CDN (the CSP would block it).
Source: `https://extensions.duckdb.org/v1.4.3/wasm_eh/parquet.duckdb_extension.wasm` `…/json.duckdb_extension.wasm` and `…/icu.duckdb_extension.wasm` (downloaded 2026-12-13 for the SQL Edge Case Generator: json gives `json_serialize_sql`, icu time zones and date arithmetic), matching `@duckdb/duckdb-wasm` 1.32.0
(DuckDB v1.4.3). DuckDB verifies the signature on load; `scripts/copy-duckdb.mjs` also checks the SHA-256.
When bumping `@duckdb/duckdb-wasm`, download the matching engine version and update the hashes.
