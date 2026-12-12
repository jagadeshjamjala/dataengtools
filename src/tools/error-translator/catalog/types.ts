export type System = 'airflow' | 'dbt' | 'spark' | 'snowflake' | 'postgres' | 'python';

export type ErrorEntry = {
  id: string;
  system: System;
  title: string;
  /** Matched against the pasted text. Must be linear (no nested quantifiers); named groups become "details". */
  pattern: RegExp;
  /** A wrapper that only reports another error (e.g. "Task exited with return code 1"): ranked last. */
  generic?: true;
  meaning: string;
  causes: { cause: string; confirm: string }[];
  steps: string[];
  fix: string; // a small before/after or config example
  docs: string; // vendor documentation, checked on the date in catalog/index.ts
  example: string; // an invented message of this shape; tests check it matches this entry first
};

export const SYSTEM_NAME: Record<System, string> = {
  airflow: 'Airflow',
  dbt: 'dbt',
  spark: 'Spark',
  snowflake: 'Snowflake',
  postgres: 'PostgreSQL',
  python: 'Python',
};
