import type { Profile } from '../types';

export default {
  id: 'dbt',
  name: 'dbt (Core)',
  category: 'transformation',
  website: 'https://www.getdbt.com/',
  repo: 'https://github.com/dbt-labs/dbt',
  docs: 'https://docs.getdbt.com/',
  problem: 'Write transformations as SELECT statements; dbt builds them in dependency order, with tests and documentation.',
  replaceOrComplement:
    'Replaces chains of hand-run SQL scripts and stored procedures for in-warehouse transformation. It does not extract or load data, and something else must schedule it.',
  useCase: 'Turn raw order and customer tables into tested reporting models in the warehouse.',
  tryFirst: 'Follow the official quickstart and run dbt build on the sample project, then break a test on purpose.',
  whenNot: 'More than you need for a handful of queries one person runs. It only transforms data that is already in the warehouse.',
  difficulty: 'intermediate',
  interfaces: ['sql', 'yaml'],
  execution: ['local', 'self-hosted', 'cloud'],
  license: {
    name: 'Apache-2.0 (source code)',
    file: 'https://github.com/dbt-labs/dbt/blob/main/LICENSE',
    osiApproved: true,
    kind: 'permissive',
    freeEdition: true,
    commercial:
      'The dbt platform (hosted IDE, scheduling, catalog, semantic layer) is paid, with a free one-seat Developer plan.',
    restrictions:
      'The repository source (dbt v2, rewritten in Rust) is Apache-2.0, but the dbt binary that dbt Labs distributes is under a separate dbt product license, which is not an open-source license. The Python v1 (dbt Core) is on the 1.latest branch. Read the product license before relying on the binary.',
  },
  solves: ['transform-warehouse'],
  verified: '2026-12-11',
  sources: [
    'https://github.com/dbt-labs/dbt/blob/main/LICENSE',
    'https://github.com/dbt-labs/dbt',
    'https://www.getdbt.com/dbt-fusion-engine-license-agreement',
    'https://www.getdbt.com/pricing',
  ],
} satisfies Profile;
