import type { Profile } from '../types';

export default {
  "id": "hop",
  "name": "Apache Hop",
  "category": "ingestion",
  "website": "https://hop.apache.org/",
  "repo": "https://github.com/apache/hop",
  "docs": "https://hop.apache.org/manual/latest/",
  "problem": "Design data pipelines and workflows visually, then run them locally, on a server, or through Apache Beam on engines such as Spark or Flink.",
  "replaceOrComplement": "An open-source option for teams used to visual ETL tools. Pipelines are saved as files, so they can be versioned.",
  "useCase": "Build a nightly file-to-database load in a GUI that teammates who do not write code can read.",
  "tryFirst": "Download Hop, start Hop GUI, and build a pipeline that reads a CSV and writes it to a table.",
  "whenNot": "If your team wants pipelines as code reviewed in pull requests, a code-first tool such as dlt or dbt fits better than a visual designer.",
  "difficulty": "beginner",
  "interfaces": [
    "gui"
  ],
  "execution": [
    "local",
    "self-hosted"
  ],
  "license": {
    "name": "Apache-2.0",
    "file": "https://github.com/apache/hop/blob/main/LICENSE",
    "osiApproved": true,
    "kind": "permissive",
    "freeEdition": true,
    "commercial": "None from the project (Apache Software Foundation).",
    "restrictions": "None."
  },
  "solves": [
    "load-database"
  ],
  "verified": "2026-12-12",
  "sources": [
    "https://github.com/apache/hop/blob/main/LICENSE",
    "https://hop.apache.org/"
  ]
} satisfies Profile;
