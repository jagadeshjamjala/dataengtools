import type { Profile } from '../types';

export default {
  id: 'duckdb',
  name: 'DuckDB',
  category: 'query-engines',
  website: 'https://duckdb.org/',
  repo: 'https://github.com/duckdb/duckdb',
  docs: 'https://duckdb.org/docs/',
  problem: 'Run analytical SQL on local files (CSV, Parquet, JSON) without setting up a database server.',
  replaceOrComplement:
    'Complements a cloud warehouse for local analysis, testing and prototyping. It runs inside your process; it is not a drop-in replacement for a managed, multi-user warehouse.',
  useCase: "Explore a large Parquet export, check a transformation's output, or prototype a query before running it on the warehouse.",
  tryFirst: "Query a CSV file directly: SELECT product, SUM(amount) FROM 'orders.csv' GROUP BY product;",
  whenNot: 'Not the first choice for a central warehouse that many users and services write to at the same time.',
  difficulty: 'beginner',
  interfaces: ['sql', 'python'],
  execution: ['local'],
  license: {
    name: 'MIT',
    file: 'https://github.com/duckdb/duckdb/blob/main/LICENSE',
    osiApproved: true,
    kind: 'permissive',
    freeEdition: true,
    commercial: 'None.',
    restrictions: 'None.',
  },
  solves: ['query-parquet', 'compare-datasets'],
  verified: '2026-12-11',
  sources: ['https://github.com/duckdb/duckdb/blob/main/LICENSE', 'https://github.com/duckdb/duckdb'],
} satisfies Profile;
