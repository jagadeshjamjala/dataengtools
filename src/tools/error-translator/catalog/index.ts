// Doc links checked 2026-12-12. Order matters: on a tie, earlier entries rank first, so Python (often the wrapper) is last.
import { airflow } from './airflow';
import { dbt } from './dbt';
import { postgres } from './postgres';
import { python } from './python';
import { snowflake } from './snowflake';
import { spark } from './spark';
import type { ErrorEntry } from './types';

export const catalog: ErrorEntry[] = [...airflow, ...dbt, ...spark, ...snowflake, ...postgres, ...python];
