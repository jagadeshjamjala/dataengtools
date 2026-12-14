// Self-host DuckDB-Wasm for the mismatch tool: copy the single-threaded "eh" bundle and the vendored,
// hash-pinned Parquet and JSON extensions into public/duckdb/. Not committed; regenerated from the pinned package.
// shortcut: only the "eh" bundle (Chrome 95+, Firefox 100+, Safari 15.2+); add mvp if older browsers matter.
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const dist = dirname(createRequire(join(root, 'package.json')).resolve('@duckdb/duckdb-wasm'));
const out = join(root, 'public/duckdb');
mkdirSync(out, { recursive: true });
for (const f of ['duckdb-eh.wasm', 'duckdb-browser-eh.worker.js']) copyFileSync(join(dist, f), join(out, f));

// Parquet for the file tools; json (json_serialize_sql parses queries) and icu (time zones, CURRENT_DATE arithmetic)
// for the SQL Edge Case Generator, whose sandbox can't load anything once external access is off.
const EXTENSIONS = {
  'v1.4.3/wasm_eh/parquet.duckdb_extension.wasm': '22765c8f7dc741cda2b571a66ac7bb355295d7d69a6c37e5315b265672984f55',
  'v1.4.3/wasm_eh/json.duckdb_extension.wasm': 'b997276c8e15cc3ebdeda340d73d15dc1c4f4755ad281280451cb0a2f79302e9',
  'v1.4.3/wasm_eh/icu.duckdb_extension.wasm': 'c152a87bf98d792ad64ef0b7bf2df89ab06ace37f49edd00b378da6163e8b38c',
};
for (const [ext, sha256] of Object.entries(EXTENSIONS)) {
  const src = join(root, 'vendor/duckdb-extensions', ext);
  const actual = createHash('sha256').update(readFileSync(src)).digest('hex');
  if (actual !== sha256) throw new Error(`${ext}: sha256 ${actual} does not match pinned ${sha256}`);
  mkdirSync(join(out, 'extensions', dirname(ext)), { recursive: true });
  copyFileSync(src, join(out, 'extensions', ext));
}
console.log('✓ DuckDB-Wasm copied to public/duckdb');
