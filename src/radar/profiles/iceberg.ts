import type { Profile } from '../types';

export default {
  id: 'iceberg',
  name: 'Apache Iceberg',
  category: 'lakehouse',
  website: 'https://iceberg.apache.org/',
  repo: 'https://github.com/apache/iceberg',
  docs: 'https://iceberg.apache.org/docs/latest/',
  problem: 'An open table format: keep large tables as files in object storage, with transactions, schema changes and time travel.',
  replaceOrComplement:
    'Lets several engines share the same tables instead of copying data into each. It is a table format, not an engine; you still need something to query it.',
  useCase: 'Keep one copy of event data in object storage that Spark writes and the warehouse reads.',
  tryFirst: 'With PyIceberg or Spark, create a table, add rows, change the schema, then query an older snapshot.',
  whenNot: "For data that lives in one warehouse and is read only by it, the warehouse's own tables are simpler.",
  difficulty: 'advanced',
  interfaces: ['sql', 'python', 'api'],
  execution: ['self-hosted', 'cloud'],
  license: {
    name: 'Apache-2.0',
    file: 'https://github.com/apache/iceberg/blob/main/LICENSE',
    osiApproved: true,
    kind: 'permissive',
    freeEdition: true,
    commercial: 'None from the project (Apache Software Foundation).',
    restrictions: 'None.',
  },
  solves: ['build-lakehouse'],
  verified: '2026-12-11',
  sources: ['https://github.com/apache/iceberg/blob/main/LICENSE', 'https://iceberg.apache.org/'],
} satisfies Profile;
