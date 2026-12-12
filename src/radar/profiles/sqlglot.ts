import type { Profile } from '../types';

export default {
  "id": "sqlglot",
  "name": "SQLGlot",
  "category": "utilities",
  "website": "https://sqlglot.com/",
  "repo": "https://github.com/tobymao/sqlglot",
  "docs": "https://sqlglot.com/",
  "problem": "Parse, format and translate SQL between more than 30 dialects, in pure Python.",
  "replaceOrComplement": "Speeds up the syntax part of a migration. It translates syntax, not behavior, so a translated query can still return different results.",
  "useCase": "Convert a folder of Teradata queries to Snowflake syntax as a first pass.",
  "tryFirst": "pip install sqlglot, then sqlglot.transpile(\"SELECT TOP 5 * FROM orders\", read=\"tsql\", write=\"snowflake\").",
  "whenNot": "Not a semantic checker: review translated queries for type, NULL and collation differences.",
  "difficulty": "intermediate",
  "interfaces": [
    "python"
  ],
  "execution": [
    "local"
  ],
  "license": {
    "name": "MIT",
    "file": "https://github.com/tobymao/sqlglot/blob/main/LICENSE",
    "osiApproved": true,
    "kind": "permissive",
    "freeEdition": true,
    "commercial": "None mentioned in the repository.",
    "restrictions": "None."
  },
  "solves": [
    "translate-sql"
  ],
  "verified": "2026-12-12",
  "sources": [
    "https://github.com/tobymao/sqlglot/blob/main/LICENSE",
    "https://github.com/tobymao/sqlglot"
  ]
} satisfies Profile;
