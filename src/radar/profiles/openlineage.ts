import type { Profile } from '../types';

export default {
  "id": "openlineage",
  "name": "OpenLineage",
  "category": "catalog",
  "website": "https://openlineage.io/",
  "repo": "https://github.com/OpenLineage/OpenLineage",
  "docs": "https://openlineage.io/docs/",
  "problem": "An open standard and API for collecting lineage events from jobs as they run.",
  "replaceOrComplement": "Not a catalog itself: it is the standard that tools such as Airflow, Spark and dbt use to send lineage to a backend such as Marquez.",
  "useCase": "Record which jobs read and wrote each table, so lineage stays accurate without hand-drawn diagrams.",
  "tryFirst": "Run Marquez (the reference backend) locally and send it lineage from an Airflow DAG through the OpenLineage provider.",
  "whenNot": "If you only need lineage inside one tool (for example dbt's docs), that tool's own lineage is simpler.",
  "difficulty": "advanced",
  "interfaces": [
    "api"
  ],
  "execution": [
    "self-hosted"
  ],
  "license": {
    "name": "Apache-2.0",
    "file": "https://github.com/OpenLineage/OpenLineage/blob/main/LICENSE",
    "osiApproved": true,
    "kind": "permissive",
    "freeEdition": true,
    "commercial": "None mentioned in the repository.",
    "restrictions": "None."
  },
  "solves": [
    "track-lineage"
  ],
  "verified": "2026-12-12",
  "sources": [
    "https://github.com/OpenLineage/OpenLineage/blob/main/LICENSE",
    "https://github.com/OpenLineage/OpenLineage"
  ]
} satisfies Profile;
