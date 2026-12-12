import type { Profile } from '../types';

export default {
  "id": "recce",
  "name": "Recce",
  "category": "utilities",
  "website": "https://datarecce.io/",
  "repo": "https://github.com/DataRecce/recce",
  "docs": "https://datarecce.io/docs",
  "problem": "Review the data impact of a dbt change: compare model results between your branch and production before merging.",
  "replaceOrComplement": "Complements dbt tests and CI: tests check rules, Recce shows what actually changed in the data.",
  "useCase": "In a pull request that edits a revenue model, check row counts and value differences against production.",
  "tryFirst": "pip install recce in a dbt project, prepare artifacts for both environments, and run recce server to compare them.",
  "whenNot": "Only for dbt projects.",
  "difficulty": "intermediate",
  "interfaces": [
    "gui",
    "sql"
  ],
  "execution": [
    "local",
    "cloud"
  ],
  "license": {
    "name": "Apache-2.0",
    "file": "https://github.com/DataRecce/recce/blob/main/LICENSE",
    "osiApproved": true,
    "kind": "permissive",
    "freeEdition": true,
    "commercial": "Recce Cloud adds collaboration and AI review features, with a free plan.",
    "restrictions": "None."
  },
  "solves": [
    "compare-datasets"
  ],
  "verified": "2026-12-12",
  "sources": [
    "https://github.com/DataRecce/recce/blob/main/LICENSE",
    "https://github.com/DataRecce/recce",
    "https://datarecce.io/pricing"
  ]
} satisfies Profile;
