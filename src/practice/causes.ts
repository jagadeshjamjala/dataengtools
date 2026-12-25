// Causes shared by Daily Data Bug and Broken Warehouse Lab, so wording and "the real tool for this" stay the same.
// `tool` is a live registry id, or '' when no live tool fits (the brief's "Schedule checker" doesn't exist).
export const causes = {
  FANOUT: { label: 'A join is multiplying rows', tool: 'join-explosion' },
  LEFT_TO_INNER: { label: 'A filter is turning a LEFT JOIN into an INNER JOIN', tool: 'sql-edge-cases' },
  NULL_NOT_IN: { label: 'A NULL inside NOT IN removes every row', tool: 'sql-edge-cases' },
  AGG_SKIPS_NULL: { label: 'The aggregate skips NULLs', tool: 'data-quality' },
  INT_DIV: { label: 'Integer division is truncating', tool: 'migration-landmines' },
  TIMEZONE: { label: 'Dates are taken in the wrong time zone', tool: 'mismatch' },
  DUP_LOAD: { label: 'The same data was loaded twice', tool: 'mismatch' },
  DATE_BOUNDARY: { label: 'The date range misses part of the period', tool: 'sql-edge-cases' },
  SCD_HISTORY: { label: 'The join matches old versions of a record', tool: 'join-explosion' },
  TEXT_VARIANTS: { label: 'Values differ only by case or spaces', tool: 'data-quality' },
  LATE_DATA: { label: 'Data arrived after the job ran', tool: 'backfill-planner' },
  STATUS_FILTER: { label: 'Rows that should be excluded by status are counted', tool: 'data-quality' },
} as const satisfies Record<string, { label: string; tool: string }>;

export type CauseId = keyof typeof causes;
export const isCause = (id: string): id is CauseId => Object.hasOwn(causes, id);
