import type { Profile } from '../types';

export default {
  "id": "grafana",
  "name": "Grafana",
  "category": "bi",
  "website": "https://grafana.com/",
  "repo": "https://github.com/grafana/grafana",
  "docs": "https://grafana.com/docs/grafana/latest/",
  "problem": "Dashboards and alerts over time-series data: metrics, logs and traces from many data sources.",
  "replaceOrComplement": "Strong for operational monitoring. It is not a replacement for a business BI tool.",
  "useCase": "Watch pipeline run times, row counts and failures on one screen, with alerts when they drift.",
  "tryFirst": "Run the Docker image, add a data source such as PostgreSQL, and build a time-series panel.",
  "whenNot": "Not the first choice for business reporting and ad-hoc analysis; a BI tool fits that better.",
  "difficulty": "beginner",
  "interfaces": [
    "gui",
    "sql"
  ],
  "execution": [
    "self-hosted",
    "cloud"
  ],
  "license": {
    "name": "AGPL-3.0-only",
    "file": "https://github.com/grafana/grafana/blob/main/LICENSE",
    "osiApproved": true,
    "kind": "copyleft",
    "freeEdition": true,
    "commercial": "Grafana Cloud (with a free tier) and Enterprise plugins are paid.",
    "restrictions": "AGPL-3.0: if you modify Grafana and let others use it over a network, you must publish your changes. Some directories are Apache-2.0 (see LICENSING.md)."
  },
  "solves": [
    "build-dashboards"
  ],
  "verified": "2026-12-12",
  "sources": [
    "https://github.com/grafana/grafana/blob/main/LICENSE",
    "https://github.com/grafana/grafana/blob/main/LICENSING.md",
    "https://grafana.com/pricing/"
  ]
} satisfies Profile;
