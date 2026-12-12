import type { Profile } from '../types';

export default {
  "id": "lakefs",
  "name": "lakeFS",
  "category": "lakehouse",
  "website": "https://lakefs.io/",
  "repo": "https://github.com/treeverse/lakeFS",
  "docs": "https://docs.lakefs.io/",
  "problem": "Version control for data in object storage: branch, commit, merge and roll back data the way you do code.",
  "replaceOrComplement": "Complements a table format (Iceberg, Delta Lake) or plain files. It versions the storage; it is not a query engine.",
  "useCase": "Test a risky backfill on a branch of the lake, then merge it only if the checks pass.",
  "tryFirst": "Run the quickstart container, create a branch, change a file on it, and compare it with main.",
  "whenNot": "Not needed if your table format's time travel already covers your rollback needs. Read the license first if you plan to offer it to anyone outside your organization.",
  "difficulty": "intermediate",
  "interfaces": [
    "api",
    "gui"
  ],
  "execution": [
    "self-hosted"
  ],
  "license": {
    "name": "Business Source License 1.1",
    "file": "https://github.com/treeverse/lakeFS/blob/master/LICENSE",
    "osiApproved": false,
    "kind": "source-available",
    "freeEdition": true,
    "commercial": "Treeverse offers other licensing arrangements through sales.",
    "restrictions": "Not open source. Free production use is allowed only for the unmodified software and only for your own organization's internal purposes; you may not offer it to third parties. Each version becomes Apache-2.0 four years after its release."
  },
  "solves": [
    "version-data",
    "build-lakehouse"
  ],
  "verified": "2026-12-12",
  "sources": [
    "https://github.com/treeverse/lakeFS/blob/master/LICENSE",
    "https://github.com/treeverse/lakeFS",
    "https://lakefs.io/blog/lakefs-business-source-license"
  ]
} satisfies Profile;
