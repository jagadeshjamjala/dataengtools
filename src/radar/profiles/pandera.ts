import type { Profile } from '../types';

export default {
  "id": "pandera",
  "name": "Pandera",
  "category": "quality",
  "website": "https://pandera.readthedocs.io/",
  "repo": "https://github.com/unionai-oss/pandera",
  "docs": "https://pandera.readthedocs.io/",
  "problem": "Validate DataFrames (pandas, Polars and others) against a schema of column types and checks, in plain Python.",
  "replaceOrComplement": "A lightweight alternative to Great Expectations when the checks live in Python next to the transformation.",
  "useCase": "Fail a pipeline step if a DataFrame has negative amounts or unexpected nulls.",
  "tryFirst": "pip install pandera, define a DataFrameModel for an orders table, and validate a DataFrame that has one bad row.",
  "whenNot": "Not for data you never load into a DataFrame; checks that run inside the warehouse (SQL assertions, dbt tests) avoid moving the data.",
  "difficulty": "beginner",
  "interfaces": [
    "python"
  ],
  "execution": [
    "local"
  ],
  "license": {
    "name": "MIT",
    "file": "https://github.com/unionai-oss/pandera/blob/main/LICENSE.txt",
    "osiApproved": true,
    "kind": "permissive",
    "freeEdition": true,
    "commercial": "None mentioned in the repository.",
    "restrictions": "None."
  },
  "solves": [
    "validate-quality"
  ],
  "verified": "2026-12-12",
  "sources": [
    "https://github.com/unionai-oss/pandera/blob/main/LICENSE.txt",
    "https://github.com/unionai-oss/pandera"
  ]
} satisfies Profile;
