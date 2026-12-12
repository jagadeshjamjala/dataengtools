import type { Ctx, Hit } from '../logic/ctx';

export type Source = 'teradata' | 'sqlserver';
export type Target = 'snowflake' | 'databricks' | 'bigquery';
export type Severity = 'wrong-numbers' | 'wrong-rows' | 'subtle';
type Example = { sql: string; source: string };

/** The target returns a different answer. verified only with that target's vendor docs or a trial run. */
export type Differs = {
  behavior: string;
  result: string; // the target's answer to the example
  example?: Example; // when the rule's example doesn't show the difference on this target
  fix: string;
  docs: string[]; // the target's side
  verified: boolean;
};
/** Not a landmine on this target: it behaves like the source, or the SQL fails loudly there. Verified in docs. */
export type Same = { same: string; docs: string[] };

export type Rule = {
  id: string;
  source: Source;
  title: string;
  severity: Severity;
  sourceBehavior: string;
  example: Example;
  sourceDocs: string[];
  targets: Partial<Record<Target, Differs | Same>>; // a missing target hasn't been researched
  detect(ctx: Ctx): Hit[]; // `why` may say {target}
};

export const isSame = (s: Differs | Same): s is Same => 'same' in s;
