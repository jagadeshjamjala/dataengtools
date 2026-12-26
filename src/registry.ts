export type Moment = 'migrating' | 'numbers-wrong' | 'failing' | 'backfilling' | 'understanding' | 'inspecting' | 'sharing' | 'practising' | 'learning';

export type Tool = {
  id: string;
  name: string;
  oneLiner: string; // the problem, in the user's words
  sample?: string; // a true example of what the tool shows; not shown on the cards (owner, 2026-12-19), kept to bring back
  moment: Moment;
  keywords: string[]; // for search
  status: 'live' | 'soon';
  href?: string; // set only for tools hosted elsewhere
  related?: { id: string; why: string }[]; // Radar profile ids, with when each is useful instead of / alongside this tool
  accepts?: { exts: string[]; max: number; min?: number }; // files it can open from the tab's workspace (src/lib/workspace.ts)
};

export const moments: { id: Moment; label: string }[] = [
  { id: 'inspecting', label: "What's in this file?" },
  { id: 'numbers-wrong', label: "Numbers don't match" },
  { id: 'failing', label: 'My pipeline failed' },
  { id: 'backfilling', label: "I'm backfilling" },
  { id: 'understanding', label: 'What does this query do?' },
  { id: 'migrating', label: "I'm migrating" },
  { id: 'sharing', label: 'I need to share data' },
  { id: 'practising', label: 'I want to practise' },
  { id: 'learning', label: "I'm learning" },
];

// The single list of tools. Homepage, search, detection and sitemap all read it.
export const tools: Tool[] = [
  {
    id: 'migration-landmines',
    name: 'Migration Landmines',
    oneLiner: 'Find the SQL that will run fine and return the wrong answer.',
    sample: 'SELECT 7/2;\nTeradata 3 · Databricks 3.5',
    moment: 'migrating',
    keywords: ['teradata', 'sql server', 'snowflake', 'databricks', 'bigquery', 'migration', 'dialect', 'tsql'],
    status: 'live',
    related: [
      { id: 'sqlglot', why: 'Translates the syntax between dialects. Use it for the conversion, and this tool for SQL that converts cleanly but returns a different answer.' },
      { id: 'datacompy', why: 'After migrating, compares the old and new outputs row by row in Python, inside a test.' },
    ],
  },
  {
    id: 'mismatch',
    name: 'File Difference Investigator',
    oneLiner: 'Not just which rows differ. Why.',
    sample: "'00123' vs '123'\ncause: leading zeros",
    moment: 'numbers-wrong',
    keywords: ['diff', 'compare', 'csv', 'parquet', 'json', 'reconcile', 'mismatch', "why don't they match"],
    accepts: { exts: ['csv', 'parquet', 'json', 'ndjson', 'jsonl'], min: 2, max: 2 },
    status: 'live',
    related: [
      { id: 'datacompy', why: 'Compares two DataFrames in Python: good inside a test suite or notebook, or for data too big for a browser tab.' },
      { id: 'recce', why: 'Compares dbt model results between a pull request and production, before you merge.' },
      { id: 'duckdb', why: 'The engine this tool runs in your browser. Use it directly to query or diff files with SQL.' },
    ],
  },
  {
    id: 'join-explosion',
    name: 'Join Explosion Detective',
    oneLiner: 'Why did the join multiply my rows, or inflate revenue?',
    sample: '1 order × 4 shipments\n= revenue counted 4 times',
    moment: 'numbers-wrong',
    keywords: ['join', 'fan-out', 'fanout', 'duplicates', 'cardinality', 'grain', 'inflated', 'many-to-many', 'row count'],
    accepts: { exts: ['csv', 'parquet', 'json', 'ndjson', 'jsonl'], min: 2, max: 2 },
    status: 'live',
    related: [
      { id: 'dbt', why: "Its unique and relationships tests catch repeated and orphan keys before they reach a join." },
      { id: 'duckdb', why: 'Run the same checks yourself with SQL on local files, using the queries from "Can\'t export data?".' },
      { id: 'great-expectations', why: 'Add a uniqueness expectation on the join key so a new duplicate fails the pipeline instead of the dashboard.' },
    ],
  },
  {
    id: 'error-translator',
    name: 'Pipeline Error Translator',
    oneLiner: 'What does this error mean, what likely caused it, and how do I check?',
    sample: 'psycopg2 UniqueViolation\n→ duplicate key (23505)',
    moment: 'failing',
    keywords: ['error', 'exception', 'traceback', 'log', 'failed', 'airflow', 'spark', 'snowflake', 'postgres', 'dbt', 'python', 'debug'],
    status: 'live',
    related: [
      { id: 'airflow', why: 'Where many of these errors show up: the task log holds the first error, which is the one to paste here.' },
      { id: 'dbt', why: 'Its data tests catch bad data (duplicates, NULLs) before it fails a load with a constraint error.' },
      { id: 'postgresql', why: 'Its documented SQLSTATE codes (like 23505) identify an error exactly; include the code when you paste.' },
    ],
  },
  {
    id: 'csv-autopsy',
    name: 'CSV Autopsy',
    oneLiner: 'Your CSV is broken. Find out exactly why, line by line.',
    sample: 'line 10: 7 fields, expected 6\nprobably an unquoted comma',
    moment: 'failing',
    keywords: ['csv', 'tsv', 'delimiter', 'quote', 'encoding', 'bom', 'utf-8', 'malformed', 'parse error', 'bad lines', 'read_csv'],
    accepts: { exts: ['csv', 'tsv', 'psv', 'txt'], max: 1 },
    status: 'live',
    related: [
      { id: 'duckdb', why: 'Its CSV reader can keep bad lines in a rejects table (store_rejects) instead of failing; the DuckDB code here sets it up.' },
      { id: 'polars', why: 'A fast DataFrame reader for clean CSV at scale, once this tool has shown the settings the file needs.' },
      { id: 'pandera', why: 'Turn what you learned here (types, allowed nulls) into checks that fail the pipeline the next time the file breaks.' },
    ],
  },
  {
    id: 'data-masking',
    name: 'Data Masking Studio',
    oneLiner: 'Share the problem, not the sensitive data.',
    sample: 'C101 \u2192 TOKEN_0TA9PX in every file\njoins, NULLs and orphans kept',
    moment: 'sharing',
    keywords: ['mask', 'masking', 'pii', 'anonymize', 'pseudonymize', 'redact', 'tokenize', 'hmac', 'gdpr', 'sensitive', 'share', 'test data'],
    accepts: { exts: ['csv', 'tsv', 'psv', 'txt', 'json', 'ndjson', 'jsonl'], max: 20 },
    status: 'live',
    related: [
      { id: 'duckdb', why: 'Query the masked files to check the bug still reproduces before you share them.' },
      { id: 'polars', why: 'For files too big for the browser: apply the same rules in a DataFrame pipeline.' },
      { id: 'pandera', why: 'Keep checking in your pipeline that masked data still has the keys and types the code expects.' },
    ],
  },
  {
    id: 'sql-edge-cases',
    name: 'SQL Edge Case Generator',
    oneLiner: "Don't just test your SQL. Try to break it.",
    sample: 'NOT IN + one NULL\n2 rows \u2192 0 rows',
    moment: 'numbers-wrong',
    keywords: ['sql', 'test', 'edge case', 'null', 'not in', 'join', 'duplicates', 'window', 'duckdb', 'bug', 'query'],
    accepts: { exts: ['csv', 'tsv', 'psv', 'txt', 'json', 'ndjson', 'jsonl'], max: 10 },
    status: 'live',
    related: [
      { id: 'duckdb', why: 'The engine this tool runs your query in; run the generated cases against your real data the same way.' },
      { id: 'sqlglot', why: 'Parses and rewrites SQL across dialects, for checks this tool does on DuckDB SQL only.' },
      { id: 'dbt', why: 'Unit tests with fixed input rows keep an edge case that broke a model from coming back.' },
    ],
  },
  {
    id: 'data-quality',
    name: 'Data Quality Detective',
    oneLiner: 'Profile a file and find what is wrong with the data: 25 checks.',
    sample: 'order_id: 2 values repeat\nship_date before order_date: 1 row',
    moment: 'failing',
    keywords: ['data quality', 'profile', 'profiling', 'duplicates', 'nulls', 'outliers', 'validation', 'pii', 'csv', 'parquet', 'json', 'checks'],
    accepts: { exts: ['csv', 'tsv', 'psv', 'txt', 'json', 'ndjson', 'jsonl', 'parquet'], max: 1 },
    status: 'live',
    related: [
      { id: 'great-expectations', why: 'Turns the checks you care about into tests that run on every load.' },
      { id: 'duckdb', why: 'Profile a file far over 50 MB from SQL on your own machine: SUMMARIZE gives counts, nulls and ranges per column.' },
      { id: 'pandera', why: 'Schema and value checks for DataFrames, inside your Python pipeline.' },
    ],
  },
  {
    id: 'schema-drift',
    name: 'Schema Drift Investigator',
    oneLiner: 'Your schema changed. What is going to break?',
    sample: 'amount NUMERIC(12,2) → (10,1)\nhigh risk: values rounded',
    moment: 'failing',
    keywords: ['schema', 'ddl', 'json schema', 'alter table', 'breaking change', 'compatibility', 'migration', 'contract', 'drift', 'column'],
    accepts: { exts: ['csv', 'tsv', 'txt', 'json', 'ndjson', 'jsonl', 'sql', 'ddl'], max: 2 },
    status: 'live',
    related: [
      { id: 'dbt', why: 'Model contracts make a build fail when a column name or type changes, so drift is caught before it ships.' },
      { id: 'sqlmesh', why: 'Its plan shows which downstream models a change affects before you apply it.' },
      { id: 'datahub', why: 'Column-level lineage across tools: which dashboards and jobs read the column you are changing.' },
    ],
  },
  {
    id: 'backfill-planner',
    name: 'Backfill Planner',
    oneLiner: 'Know how long the backfill takes, and how to rerun it safely, before you start.',
    sample: '2026-01-01 → 2026-03-31\n13 chunks of 7 days',
    moment: 'backfilling',
    keywords: ['airflow', 'dbt', 'backfill', 'rerun', 'chunks', 'microbatch'],
    status: 'live',
    related: [
      { id: 'airflow', why: 'Runs the backfill. This tool writes its Airflow 2 and Airflow 3 backfill commands.' },
      { id: 'dbt', why: 'Microbatch models backfill with --event-time-start and --event-time-end, which this tool writes per chunk.' },
    ],
  },
  {
    id: 'json-flattener',
    name: 'JSON Flattener',
    oneLiner: 'Turn nested JSON into a flat table, and the SQL that does it in your warehouse.',
    moment: 'inspecting',
    keywords: ['json', 'ndjson', 'jsonl', 'flatten', 'nested', 'explode', 'unnest', 'lateral flatten', 'variant', 'semi-structured', 'snowflake', 'bigquery', 'databricks', 'duckdb'],
    accepts: { exts: ['json', 'ndjson', 'jsonl'], max: 1 },
    status: 'live',
    related: [
      { id: 'duckdb', why: 'Reads JSON files directly with read_json and unnest; run the generated DuckDB SQL on files too big for a browser tab.' },
      { id: 'dlt', why: 'Loads nested JSON from APIs and splits arrays into child tables automatically, when this is a pipeline rather than a one-off query.' },
      { id: 'polars', why: 'Flattens JSON in Python (unnest and explode) when the data never goes through a warehouse.' },
    ],
  },
  {
    id: 'parquet-inspector',
    name: 'Parquet Inspector',
    oneLiner: "See what's really inside a Parquet file, and what will hurt you downstream.",
    moment: 'inspecting',
    keywords: ['parquet', 'footer', 'metadata', 'row group', 'schema', 'compression', 'snappy', 'zstd', 'int96', 'statistics', 'small files', 'ddl', 'pyarrow', 'spark'],
    accepts: { exts: ['parquet'], max: 500 },
    status: 'live',
    related: [
      { id: 'duckdb', why: "parquet_metadata() and parquet_schema() show the same footer from SQL, and it reads the rows too." },
      { id: 'delta-lake', why: 'OPTIMIZE compacts small files and Z-ORDER sorts them for pruning: the fixes for small files and poor pruning.' },
      { id: 'iceberg', why: 'rewrite_data_files and sort orders fix small files and pruning for tables, not one file at a time.' },
    ],
  },
  {
    id: 'incident-update',
    name: 'Incident Update Writer',
    oneLiner: 'Write the incident update stakeholders actually need, in two minutes.',
    moment: 'failing',
    keywords: ['incident', 'outage', 'status update', 'stakeholders', 'communication', 'slack', 'email', 'postmortem', 'sev1', 'sev2', 'data incident', 'stale data', 'eta'],
    status: 'live',
    related: [
      { id: 'datahub', why: "Lineage shows which dashboards and reports read the broken table, so \"What's affected\" is complete." },
      { id: 'great-expectations', why: 'Freshness and volume checks that catch the next incident before a stakeholder does.' },
    ],
  },
  {
    id: 'daily-data-bug',
    name: 'Daily Data Bug',
    oneLiner: 'One broken query a day. Three guesses to name the bug.',
    moment: 'practising',
    keywords: ['puzzle', 'daily', 'practice', 'practise', 'quiz', 'game', 'sql', 'bug', 'interview', 'learn'],
    status: 'live',
    related: [
      { id: 'duckdb', why: 'Every puzzle was run in DuckDB: paste the tables and the query into it to try your own fix.' },
      { id: 'dbt', why: 'Its unique, not_null and relationships tests catch several of these bugs in a pipeline, before a stakeholder does.' },
    ],
  },
  {
    id: 'broken-warehouse',
    name: 'Broken Warehouse Lab',
    oneLiner: 'A real warehouse with real problems. Find them with SQL.',
    moment: 'practising',
    keywords: ['practice', 'practise', 'sql', 'warehouse', 'lab', 'exercise', 'interview', 'debug', 'scd', 'late data', 'learn'],
    status: 'live',
    related: [
      { id: 'duckdb', why: 'The engine the lab runs in your browser. The same SQL works on your own files in DuckDB.' },
      { id: 'dbt', why: 'Snapshots build history tables like customer_dim, and accepted_values and relationships tests catch the problems planted here.' },
    ],
  },
  {
    id: 'sql-flow-diagram',
    name: 'SQL Flow Diagram',
    oneLiner: 'See how a long query with CTEs fits together.',
    moment: 'understanding',
    keywords: ['cte', 'lineage', 'diagram', 'visualize', 'query'],
    status: 'soon', // hosted elsewhere: set href and status 'live' once the URL is known
  },
  {
    id: 'skillspider',
    name: 'SkillSpider',
    oneLiner: 'Map your skill web and find your data identity in 15 questions.',
    sample: '15 questions\n7 skill areas · your archetype',
    moment: 'learning',
    keywords: ['skills', 'career', 'roadmap', 'assessment', 'archetype'],
    status: 'live',
    href: 'https://skillspider.netlify.app/',
  },
  {
    id: 'de-anatomy',
    name: 'DE Anatomy',
    oneLiner: 'Every system of a data platform, dissected stage by stage.',
    sample: '5 systems · 11 organs\none pipeline, dissected',
    moment: 'learning',
    keywords: ['architecture', 'platform', 'concepts', 'learn', 'quiz'],
    status: 'live',
    href: 'https://jagadeshjamjala.github.io/de-anatomy/',
  },
];

export const toolById = (id: string) => tools.find((t) => t.id === id);

/** Where a tool opens, or null if it can't be opened yet. */
export function toolUrl(t: Tool, base: string): string | null {
  if (t.status !== 'live') return null;
  return t.href ?? `${base}lab/${t.id}/`;
}

/** Tools with a page in this repo. Their pre-Lab URLs (/tools/<id>/) redirect, so shared links keep working. */
export const pagedTools = () => tools.filter((t) => t.status === 'live' && !t.href);

/** Lab tools that list a Radar profile as related ("Try it in the Lab"). */
export const labToolsFor = (profileId: string) => pagedTools().filter((t) => t.related?.some((r) => r.id === profileId));
