import type { Profile } from '../types';

export default {
  id: 'airflow',
  name: 'Apache Airflow',
  category: 'orchestration',
  website: 'https://airflow.apache.org/',
  repo: 'https://github.com/apache/airflow',
  docs: 'https://airflow.apache.org/docs/',
  problem: 'Schedule and monitor pipelines written as Python DAGs, with retries, backfills and a web UI.',
  replaceOrComplement:
    'The long-standing default for batch orchestration. It schedules and runs your jobs; the heavy data work should happen in the systems it calls.',
  useCase: 'Run nightly loads and dbt builds in order, retry failures, and backfill a missed week.',
  tryFirst: 'Run airflow standalone on your laptop and trigger one of the example DAGs.',
  whenNot: 'Probably overkill for one simple script that runs once a day; cron or a CI schedule may be enough.',
  difficulty: 'intermediate',
  interfaces: ['python', 'gui'],
  execution: ['self-hosted', 'cloud'],
  license: {
    name: 'Apache-2.0',
    file: 'https://github.com/apache/airflow/blob/main/LICENSE',
    osiApproved: true,
    kind: 'permissive',
    freeEdition: true,
    commercial: 'None from the project (Apache Software Foundation). Several companies sell managed Airflow.',
    restrictions: 'None.',
  },
  solves: ['schedule-pipeline'],
  verified: '2026-12-11',
  sources: ['https://github.com/apache/airflow/blob/main/LICENSE', 'https://airflow.apache.org/'],
} satisfies Profile;
