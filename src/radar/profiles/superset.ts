import type { Profile } from '../types';

export default {
  "id": "superset",
  "name": "Apache Superset",
  "category": "bi",
  "website": "https://superset.apache.org/",
  "repo": "https://github.com/apache/superset",
  "docs": "https://superset.apache.org/docs/intro",
  "problem": "Build dashboards and explore data in the browser, with SQL or a point-and-click chart builder.",
  "replaceOrComplement": "An open-source alternative to commercial BI tools for many dashboarding needs. Feature depth differs, so check the charts and permissions you need.",
  "useCase": "Give the team dashboards on top of the warehouse without per-seat BI licenses.",
  "tryFirst": "Start it with Docker Compose as the quickstart shows and build a chart from the example datasets.",
  "whenNot": "If many non-technical users need polished self-service analytics and nobody can run the server, a hosted BI tool may serve them better.",
  "difficulty": "intermediate",
  "interfaces": [
    "sql",
    "gui"
  ],
  "execution": [
    "self-hosted"
  ],
  "license": {
    "name": "Apache-2.0",
    "file": "https://github.com/apache/superset/blob/master/LICENSE.txt",
    "osiApproved": true,
    "kind": "permissive",
    "freeEdition": true,
    "commercial": "None from the project (Apache Software Foundation). Vendors sell hosted Superset.",
    "restrictions": "None."
  },
  "solves": [
    "build-dashboards"
  ],
  "verified": "2026-12-12",
  "sources": [
    "https://github.com/apache/superset/blob/master/LICENSE.txt",
    "https://superset.apache.org/"
  ]
} satisfies Profile;
