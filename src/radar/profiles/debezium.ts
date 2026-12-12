import type { Profile } from '../types';

export default {
  "id": "debezium",
  "name": "Debezium",
  "category": "streaming",
  "website": "https://debezium.io/",
  "repo": "https://github.com/debezium/debezium",
  "docs": "https://debezium.io/documentation/",
  "problem": "Capture every insert, update and delete from a database's transaction log and publish them as events (change data capture).",
  "replaceOrComplement": "Replaces polling queries or dual writes for keeping other systems in step with a database.",
  "useCase": "Stream changes from the orders database into Kafka, and from there into the warehouse within seconds.",
  "tryFirst": "Follow the tutorial: start the Docker images and watch change events appear as you edit rows in the example database.",
  "whenNot": "Overkill when a nightly or incremental extract is fresh enough. It needs access to the database log and a runtime such as Kafka Connect to operate.",
  "difficulty": "advanced",
  "interfaces": [
    "api"
  ],
  "execution": [
    "self-hosted"
  ],
  "license": {
    "name": "Apache-2.0",
    "file": "https://github.com/debezium/debezium/blob/main/LICENSE.txt",
    "osiApproved": true,
    "kind": "permissive",
    "freeEdition": true,
    "commercial": "None mentioned in the repository.",
    "restrictions": "None. (The DDL parser grammars are MIT-licensed.)"
  },
  "solves": [
    "capture-changes",
    "stream-events"
  ],
  "verified": "2026-12-12",
  "sources": [
    "https://github.com/debezium/debezium/blob/main/LICENSE.txt",
    "https://github.com/debezium/debezium"
  ]
} satisfies Profile;
