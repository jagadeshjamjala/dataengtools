import type { Profile } from '../types';

export default {
  "id": "clickhouse",
  "name": "ClickHouse",
  "category": "query-engines",
  "website": "https://clickhouse.com/",
  "repo": "https://github.com/ClickHouse/ClickHouse",
  "docs": "https://clickhouse.com/docs",
  "problem": "A fast columnar database for analytical queries over very large tables, often in real time.",
  "replaceOrComplement": "Can serve as an analytics warehouse or a real-time analytics backend. Joins and updates work differently from a classic warehouse, so design the data model around it.",
  "useCase": "Power a dashboard over billions of event rows with sub-second queries.",
  "tryFirst": "Run clickhouse local on your laptop and query a Parquet file with SQL, with no server to set up.",
  "whenNot": "Not a transactional database for frequent single-row updates, and running your own cluster takes real operations work.",
  "difficulty": "intermediate",
  "interfaces": [
    "sql"
  ],
  "execution": [
    "local",
    "self-hosted",
    "cloud"
  ],
  "license": {
    "name": "Apache-2.0",
    "file": "https://github.com/ClickHouse/ClickHouse/blob/master/LICENSE",
    "osiApproved": true,
    "kind": "permissive",
    "freeEdition": true,
    "commercial": "ClickHouse Cloud is a paid managed service with a free trial. The self-hosted database is free.",
    "restrictions": "None."
  },
  "solves": [
    "query-parquet"
  ],
  "verified": "2026-12-12",
  "sources": [
    "https://github.com/ClickHouse/ClickHouse/blob/master/LICENSE",
    "https://github.com/ClickHouse/ClickHouse",
    "https://clickhouse.com/pricing"
  ]
} satisfies Profile;
