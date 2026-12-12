import type { Profile } from '../types';

export default {
  "id": "kestra",
  "name": "Kestra",
  "category": "orchestration",
  "website": "https://kestra.io/",
  "repo": "https://github.com/kestra-io/kestra",
  "docs": "https://kestra.io/docs",
  "problem": "Orchestrate workflows declared in YAML, triggered by schedules or events, with a web UI and many built-in plugins.",
  "replaceOrComplement": "An alternative to Airflow or Dagster for teams who prefer YAML to Python.",
  "useCase": "Run a script, a SQL load and a notification in order whenever a file lands in a bucket.",
  "tryFirst": "Start it with Docker as the quickstart shows, then create and run a hello-world flow in the UI.",
  "whenNot": "If your pipelines are mostly Python and your team wants them as Python code, a Python-native orchestrator may fit better.",
  "difficulty": "intermediate",
  "interfaces": [
    "yaml",
    "gui"
  ],
  "execution": [
    "self-hosted",
    "cloud"
  ],
  "license": {
    "name": "Apache-2.0",
    "file": "https://github.com/kestra-io/kestra/blob/develop/LICENSE",
    "osiApproved": true,
    "kind": "permissive",
    "freeEdition": true,
    "commercial": "Kestra Enterprise (SSO, RBAC, audit logs, multi-tenancy, support) and Kestra Cloud are paid. Kestra Core is open source.",
    "restrictions": "None."
  },
  "solves": [
    "schedule-pipeline"
  ],
  "verified": "2026-12-12",
  "sources": [
    "https://github.com/kestra-io/kestra/blob/develop/LICENSE",
    "https://kestra.io/pricing"
  ]
} satisfies Profile;
