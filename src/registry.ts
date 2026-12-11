export type Moment = 'migrating' | 'numbers-wrong' | 'backfilling' | 'understanding' | 'learning';

export type Tool = {
  id: string;
  name: string;
  oneLiner: string; // the problem, in the user's words
  moment: Moment;
  keywords: string[]; // for search
  status: 'live' | 'soon';
  href?: string; // set only for tools hosted elsewhere
};

export const moments: { id: Moment; label: string }[] = [
  { id: 'migrating', label: "I'm migrating" },
  { id: 'numbers-wrong', label: "Numbers don't match" },
  { id: 'backfilling', label: "I'm backfilling" },
  { id: 'understanding', label: 'What does this query do?' },
  { id: 'learning', label: "I'm learning" },
];

// The single list of tools. Homepage, search, detection and sitemap all read it.
export const tools: Tool[] = [
  {
    id: 'migration-landmines',
    name: 'Migration Landmines',
    oneLiner: 'Find the SQL that will run fine and return the wrong answer.',
    moment: 'migrating',
    keywords: ['teradata', 'sql server', 'snowflake', 'migration', 'dialect', 'tsql'],
    status: 'live',
  },
  {
    id: 'mismatch',
    name: "Why Don't They Match?",
    oneLiner: 'Not just which rows differ. Why.',
    moment: 'numbers-wrong',
    keywords: ['diff', 'compare', 'csv', 'parquet', 'reconcile', 'mismatch'],
    status: 'live',
  },
  {
    id: 'backfill-planner',
    name: 'Backfill Planner',
    oneLiner: 'Know how long the backfill takes, and how to rerun it safely, before you start.',
    moment: 'backfilling',
    keywords: ['airflow', 'dbt', 'backfill', 'rerun', 'chunks', 'microbatch'],
    status: 'live',
  },
  {
    id: 'sql-flow-diagram',
    name: 'SQL Flow Diagram',
    oneLiner: 'See how a long query with CTEs fits together.',
    moment: 'understanding',
    keywords: ['cte', 'lineage', 'diagram', 'visualize', 'query'],
    status: 'soon', // hosted elsewhere: set href and status 'live' once the URL is known
  },
  {
    id: 'skillspider',
    name: 'SkillSpider',
    oneLiner: 'See which data engineering skills to learn next.',
    moment: 'learning',
    keywords: ['skills', 'career', 'roadmap'],
    status: 'soon', // hosted elsewhere
  },
  {
    id: 'de-anatomy',
    name: 'DE Anatomy',
    oneLiner: 'How the parts of a data platform fit together.',
    moment: 'learning',
    keywords: ['architecture', 'platform', 'concepts'],
    status: 'soon', // hosted elsewhere
  },
];

export const toolById = (id: string) => tools.find((t) => t.id === id);

/** Where a tool opens, or null if it can't be opened yet. */
export function toolUrl(t: Tool, base: string): string | null {
  if (t.status !== 'live') return null;
  return t.href ?? `${base}lab/${t.id}/`;
}

/** Tools with a page in this repo. Their pre-Lab URLs (/tools/<id>/) redirect, so shared links keep working. */
export const pagedTools = () => tools.filter((t) => t.status === 'live' && !t.href);
