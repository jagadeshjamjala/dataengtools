import type { Profile } from '../types';

export default {
  id: 'dlt',
  name: 'dlt',
  category: 'ingestion',
  website: 'https://dlthub.com/',
  repo: 'https://github.com/dlt-hub/dlt',
  docs: 'https://dlthub.com/docs',
  problem: 'Load data from APIs, databases and files into a warehouse or lake with a Python library that infers schemas and loads incrementally.',
  replaceOrComplement:
    'Can replace hand-written extract-and-load scripts. It complements an orchestrator, which still schedules it. It is a library, not a no-code connector catalog.',
  useCase: 'Pull a REST API into DuckDB or Snowflake every hour, loading only the records that are new.',
  tryFirst: 'pip install dlt, then load a public REST API into a local DuckDB file with the rest_api source.',
  whenNot: 'If you want a no-code tool with a UI and managed connectors, a Python library is the wrong shape.',
  difficulty: 'intermediate',
  interfaces: ['python'],
  execution: ['local', 'self-hosted'],
  license: {
    name: 'Apache-2.0',
    file: 'https://github.com/dlt-hub/dlt/blob/devel/LICENSE.txt',
    osiApproved: true,
    kind: 'permissive',
    freeEdition: true,
    commercial: 'dltHub is a paid managed platform for running dlt pipelines. The dlt library itself is free.',
    restrictions: 'None.',
  },
  solves: ['load-api', 'load-database'],
  verified: '2026-12-11',
  sources: ['https://github.com/dlt-hub/dlt/blob/devel/LICENSE.txt', 'https://github.com/dlt-hub/dlt', 'https://dlthub.com/pricing'],
} satisfies Profile;
