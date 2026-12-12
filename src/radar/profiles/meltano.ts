import type { Profile } from '../types';

export default {
  "id": "meltano",
  "name": "Meltano",
  "category": "ingestion",
  "website": "https://meltano.com/",
  "repo": "https://github.com/meltano/meltano",
  "docs": "https://docs.meltano.com/",
  "problem": "Run and manage Singer extract-and-load connectors (taps and targets) as a project configured in YAML and kept in git.",
  "replaceOrComplement": "An open-source alternative to hosted extract-and-load services, for teams willing to run it themselves.",
  "useCase": "Load a SaaS API and a PostgreSQL database into the warehouse on a schedule, with the configuration reviewed in git.",
  "tryFirst": "Follow the quickstart: add a tap and a target with meltano add, then meltano run them.",
  "whenNot": "Connector quality varies because many Singer taps are community-maintained; check the one you need before committing to it.",
  "difficulty": "intermediate",
  "interfaces": [
    "yaml"
  ],
  "execution": [
    "local",
    "self-hosted"
  ],
  "license": {
    "name": "MIT",
    "file": "https://github.com/meltano/meltano/blob/main/LICENSE",
    "osiApproved": true,
    "kind": "permissive",
    "freeEdition": true,
    "commercial": "None mentioned in the repository.",
    "restrictions": "None."
  },
  "solves": [
    "load-api",
    "load-database"
  ],
  "verified": "2026-12-12",
  "sources": [
    "https://github.com/meltano/meltano/blob/main/LICENSE",
    "https://github.com/meltano/meltano"
  ]
} satisfies Profile;
