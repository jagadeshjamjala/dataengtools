import type { Profile } from '../types';

export default {
  "id": "delta-lake",
  "name": "Delta Lake",
  "category": "lakehouse",
  "website": "https://delta.io/",
  "repo": "https://github.com/delta-io/delta",
  "docs": "https://docs.delta.io/",
  "problem": "An open table format that adds transactions, schema enforcement and time travel to Parquet files in object storage.",
  "replaceOrComplement": "An alternative to Apache Iceberg. Spark is its main engine; other engines read and write it through connectors.",
  "useCase": "Make a data lake on object storage safe for concurrent writes and easy to roll back.",
  "tryFirst": "With PySpark and the delta-spark package, write a table, update a row, then read the previous version.",
  "whenNot": "For data that lives in one warehouse and is read only by it, the warehouse's own tables are simpler.",
  "difficulty": "advanced",
  "interfaces": [
    "sql",
    "python"
  ],
  "execution": [
    "self-hosted",
    "cloud"
  ],
  "license": {
    "name": "Apache-2.0",
    "file": "https://github.com/delta-io/delta/blob/master/LICENSE.txt",
    "osiApproved": true,
    "kind": "permissive",
    "freeEdition": true,
    "commercial": "None mentioned in the repository.",
    "restrictions": "None."
  },
  "solves": [
    "build-lakehouse"
  ],
  "verified": "2026-12-12",
  "sources": [
    "https://github.com/delta-io/delta/blob/master/LICENSE.txt",
    "https://github.com/delta-io/delta"
  ]
} satisfies Profile;
