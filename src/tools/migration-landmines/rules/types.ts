import type { Ctx, Hit } from '../logic/ctx';

export type Source = 'teradata' | 'sqlserver';
export type Severity = 'wrong-numbers' | 'wrong-rows' | 'subtle';

export type Rule = {
  id: string;
  source: Source;
  title: string;
  severity: Severity;
  sourceBehavior: string;
  targetBehavior: string;
  example: { sql: string; source: string; target: string };
  fix: string;
  docs: string[]; // evidence: vendor docs for the source side and for Snowflake
  verified: boolean; // true only after the behavior is confirmed in vendor docs or on Snowflake
  detect(ctx: Ctx): Hit[];
};
