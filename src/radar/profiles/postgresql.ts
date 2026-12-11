import type { Profile } from '../types';

export default {
  id: 'postgresql',
  name: 'PostgreSQL',
  category: 'query-engines',
  website: 'https://www.postgresql.org/',
  repo: 'https://github.com/postgres/postgres',
  docs: 'https://www.postgresql.org/docs/',
  problem: 'A general-purpose relational database: reliable transactions, rich SQL and a large set of extensions.',
  replaceOrComplement:
    'Often the application database and a good small analytics database. It stores rows, so very large analytical scans are slower than in a columnar warehouse.',
  useCase: 'Keep pipeline state and metadata, serve a modest reporting mart, or act as the source system you replicate from.',
  tryFirst: 'Start it in Docker, load a CSV with \\copy, and run a GROUP BY over it.',
  whenNot: 'Not the best sole engine for scanning billions of rows of analytics; a columnar engine handles that better.',
  difficulty: 'intermediate',
  interfaces: ['sql'],
  execution: ['local', 'self-hosted', 'cloud'],
  license: {
    name: 'PostgreSQL License',
    file: 'https://github.com/postgres/postgres/blob/master/COPYRIGHT',
    osiApproved: true,
    kind: 'permissive',
    freeEdition: true,
    commercial: 'None from the project. Many companies sell hosted PostgreSQL.',
    restrictions: 'None.',
  },
  solves: ['app-database'],
  verified: '2026-12-11',
  sources: ['https://github.com/postgres/postgres/blob/master/COPYRIGHT', 'https://www.postgresql.org/about/licence/'],
} satisfies Profile;
