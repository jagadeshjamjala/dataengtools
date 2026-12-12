import type { Profile } from '../types';

export default {
  "id": "openmetadata",
  "name": "OpenMetadata",
  "category": "catalog",
  "website": "https://open-metadata.org/",
  "repo": "https://github.com/open-metadata/OpenMetadata",
  "docs": "https://docs.open-metadata.org/",
  "problem": "A metadata platform that combines discovery, lineage, data quality tests and governance in one UI.",
  "replaceOrComplement": "An open-source alternative to commercial catalogs. It overlaps with DataHub.",
  "useCase": "Give analysts one place to search tables, read their descriptions and see who owns them.",
  "tryFirst": "Start it locally with Docker as the quickstart shows, then connect a sample database.",
  "whenNot": "As with any catalog, running it is real work, and a small team may not need one yet.",
  "difficulty": "advanced",
  "interfaces": [
    "gui",
    "api"
  ],
  "execution": [
    "self-hosted",
    "cloud"
  ],
  "license": {
    "name": "Apache-2.0",
    "file": "https://github.com/open-metadata/OpenMetadata/blob/main/LICENSE",
    "osiApproved": true,
    "kind": "permissive",
    "freeEdition": true,
    "commercial": "Collate, linked from the repository, is a paid managed version with a free tier.",
    "restrictions": "None."
  },
  "solves": [
    "find-data",
    "track-lineage",
    "validate-quality"
  ],
  "verified": "2026-12-12",
  "sources": [
    "https://github.com/open-metadata/OpenMetadata/blob/main/LICENSE",
    "https://github.com/open-metadata/OpenMetadata",
    "https://www.getcollate.io/pricing"
  ]
} satisfies Profile;
