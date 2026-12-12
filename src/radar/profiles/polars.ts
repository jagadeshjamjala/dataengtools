import type { Profile } from '../types';

export default {
  "id": "polars",
  "name": "Polars",
  "category": "query-engines",
  "website": "https://pola.rs/",
  "repo": "https://github.com/pola-rs/polars",
  "docs": "https://docs.pola.rs/",
  "problem": "A fast DataFrame library for Python and Rust, with a lazy API that optimizes the whole query before running it.",
  "replaceOrComplement": "A faster alternative to pandas for many data-wrangling jobs. Its API is different, so existing pandas code needs rewriting.",
  "useCase": "Clean and aggregate a few gigabytes of Parquet on one machine instead of starting a Spark cluster.",
  "tryFirst": "pip install polars, then pl.scan_parquet('orders.parquet').group_by('product').agg(pl.col('amount').sum()).collect().",
  "whenNot": "If your code and libraries are built around pandas and speed is fine, switching buys little.",
  "difficulty": "intermediate",
  "interfaces": [
    "python"
  ],
  "execution": [
    "local"
  ],
  "license": {
    "name": "MIT",
    "file": "https://github.com/pola-rs/polars/blob/main/LICENSE",
    "osiApproved": true,
    "kind": "permissive",
    "freeEdition": true,
    "commercial": "None mentioned in the repository.",
    "restrictions": "None."
  },
  "solves": [
    "query-parquet"
  ],
  "verified": "2026-12-12",
  "sources": [
    "https://github.com/pola-rs/polars/blob/main/LICENSE",
    "https://github.com/pola-rs/polars"
  ]
} satisfies Profile;
