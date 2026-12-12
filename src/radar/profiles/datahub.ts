import type { Profile } from '../types';

export default {
  "id": "datahub",
  "name": "DataHub",
  "category": "catalog",
  "website": "https://datahub.com/",
  "repo": "https://github.com/datahub-project/datahub",
  "docs": "https://docs.datahub.com/",
  "problem": "A metadata catalog: search data assets and see their owners, documentation and column-level lineage across tools.",
  "replaceOrComplement": "An open-source alternative to commercial data catalogs, if you run it yourself.",
  "useCase": "Find which dashboards break if a warehouse column is dropped.",
  "tryFirst": "Follow the quickstart to start it locally with Docker, then ingest metadata from a sample source.",
  "whenNot": "A real deployment has many moving parts; a small team with a handful of tables may not need a catalog yet.",
  "difficulty": "advanced",
  "interfaces": [
    "gui",
    "api",
    "python"
  ],
  "execution": [
    "self-hosted",
    "cloud"
  ],
  "license": {
    "name": "Apache-2.0",
    "file": "https://github.com/datahub-project/datahub/blob/master/LICENSE",
    "osiApproved": true,
    "kind": "permissive",
    "freeEdition": true,
    "commercial": "DataHub Cloud is a paid managed version with extra features such as data observability.",
    "restrictions": "None."
  },
  "solves": [
    "track-lineage",
    "find-data"
  ],
  "verified": "2026-12-12",
  "sources": [
    "https://github.com/datahub-project/datahub/blob/master/LICENSE",
    "https://github.com/datahub-project/datahub",
    "https://datahub.com/products/cloud-vs-core/"
  ]
} satisfies Profile;
