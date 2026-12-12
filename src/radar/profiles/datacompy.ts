import type { Profile } from '../types';

export default {
  "id": "datacompy",
  "name": "DataComPy",
  "category": "utilities",
  "website": "https://capitalone.github.io/datacompy/",
  "repo": "https://github.com/capitalone/datacompy",
  "docs": "https://capitalone.github.io/datacompy/",
  "problem": "Compare two DataFrames in Python and get a report of matching and mismatching rows and columns.",
  "replaceOrComplement": "Replaces ad-hoc pandas merges written to check whether two tables agree.",
  "useCase": "After a migration, compare the old and new outputs of a table, row by row, inside a test.",
  "tryFirst": "pip install datacompy, load two CSVs into pandas, and print the comparison report on a join column.",
  "whenNot": "It reports which values differ, not why. Very large tables need its Spark support or a comparison inside the database.",
  "difficulty": "beginner",
  "interfaces": [
    "python"
  ],
  "execution": [
    "local"
  ],
  "license": {
    "name": "Apache-2.0",
    "file": "https://github.com/capitalone/datacompy/blob/main/LICENSE",
    "osiApproved": true,
    "kind": "permissive",
    "freeEdition": true,
    "commercial": "None mentioned in the repository.",
    "restrictions": "None."
  },
  "solves": [
    "compare-datasets"
  ],
  "verified": "2026-12-12",
  "sources": [
    "https://github.com/capitalone/datacompy/blob/main/LICENSE",
    "https://github.com/capitalone/datacompy"
  ]
} satisfies Profile;
