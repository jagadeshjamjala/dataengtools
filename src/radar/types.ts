export const categories = {
  ingestion: 'Data ingestion',
  'query-engines': 'Databases & query engines',
  transformation: 'Data transformation',
  orchestration: 'Orchestration',
  quality: 'Data quality',
  streaming: 'Streaming & CDC',
  lakehouse: 'Lakehouse & storage',
  catalog: 'Catalog & lineage',
  bi: 'BI & visualization',
  utilities: 'Developer utilities',
} as const;

// "I want to solve…" choices, shown as the "I want to…" dropdown on /radar/ (chips in the Stack Builder). Every one must have at least one profile (tested).
export const problems = {
  'load-api': 'Load data from an API',
  'load-database': 'Copy data out of a database',
  'compare-datasets': 'Compare two datasets',
  'query-parquet': 'Query Parquet or CSV files',
  'transform-warehouse': 'Transform data in the warehouse',
  'schedule-pipeline': 'Schedule a pipeline',
  'validate-quality': 'Validate data quality',
  'track-lineage': 'Track lineage',
  'stream-events': 'Stream events',
  'build-lakehouse': 'Build a lakehouse',
  'app-database': 'Run an application database',
  'build-dashboards': 'Build dashboards',
  'translate-sql': 'Translate SQL between dialects',
  'capture-changes': 'Capture database changes (CDC)',
  'version-data': 'Version and roll back data',
  'find-data': 'Find and document data',
} as const;

export const difficulties = { beginner: 'Beginner', intermediate: 'Intermediate', advanced: 'Advanced' } as const;
export const interfaces = { sql: 'SQL', python: 'Python', gui: 'GUI', yaml: 'YAML', api: 'API' } as const;
export const executions = { local: 'Local', 'self-hosted': 'Self-hosted', cloud: 'Cloud', hybrid: 'Hybrid' } as const;
export const licenseKinds = {
  permissive: 'Permissive open source',
  copyleft: 'Copyleft open source',
  'source-available': 'Source-available (not open source)',
  'free-tier': 'Free tier only (not open source)',
} as const;

export type Category = keyof typeof categories;
export type Problem = keyof typeof problems;
export type Difficulty = keyof typeof difficulties;
export type Interface = keyof typeof interfaces;
export type Execution = keyof typeof executions;
export type LicenseKind = keyof typeof licenseKinds;

export type Profile = {
  id: string; // must match the file name
  name: string;
  category: Category;
  website: string;
  repo: string;
  docs: string;
  problem: string; // what it solves, in plain English
  replaceOrComplement: string; // never claim a full replacement unless true
  useCase: string;
  tryFirst: string;
  whenNot: string; // "When I wouldn't choose this"
  difficulty: Difficulty;
  interfaces: Interface[];
  execution: Execution[];
  license: {
    name: string;
    file: string; // link to the actual license file
    osiApproved: boolean;
    kind: LicenseKind;
    freeEdition: boolean;
    commercial: string; // what is sold separately, in plain English
    restrictions: string; // 'None.' when there are none
  };
  solves: Problem[];
  verified: string; // YYYY-MM-DD: license, editions and links last checked
  sources: string[]; // where the license and edition facts came from
};
