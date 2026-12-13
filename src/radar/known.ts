import type { Problem } from './types';

// Tools people already use that aren't Radar profiles, mapped to the Radar's jobs ("problems"). Owner-reviewed.
// Only the jobs each tool is commonly bought for; never a claim that a Radar tool replaces it.
export type KnownTool = { id: string; name: string; solves: Problem[] };

export const knownTools: KnownTool[] = [
  { id: 'fivetran', name: 'Fivetran', solves: ['load-api', 'load-database', 'capture-changes'] },
  { id: 'stitch', name: 'Stitch', solves: ['load-api', 'load-database'] },
  { id: 'matillion', name: 'Matillion', solves: ['load-api', 'load-database', 'transform-warehouse'] },
  { id: 'informatica', name: 'Informatica PowerCenter', solves: ['load-database', 'transform-warehouse'] },
  { id: 'talend', name: 'Talend', solves: ['load-database', 'transform-warehouse'] },
  { id: 'ssis', name: 'SQL Server Integration Services (SSIS)', solves: ['load-database', 'transform-warehouse'] },
  { id: 'adf', name: 'Azure Data Factory', solves: ['load-api', 'load-database', 'schedule-pipeline'] },
  { id: 'glue', name: 'AWS Glue', solves: ['load-database', 'transform-warehouse', 'find-data'] },
  { id: 'control-m', name: 'Control-M', solves: ['schedule-pipeline'] },
  { id: 'goldengate', name: 'Oracle GoldenGate', solves: ['capture-changes'] },
  { id: 'confluent-cloud', name: 'Confluent Cloud', solves: ['stream-events', 'capture-changes'] },
  { id: 'kinesis', name: 'Amazon Kinesis', solves: ['stream-events'] },
  { id: 'monte-carlo', name: 'Monte Carlo', solves: ['validate-quality', 'track-lineage'] },
  { id: 'collibra', name: 'Collibra', solves: ['find-data', 'track-lineage'] },
  { id: 'alation', name: 'Alation', solves: ['find-data', 'track-lineage'] },
  { id: 'tableau', name: 'Tableau', solves: ['build-dashboards'] },
  { id: 'power-bi', name: 'Power BI', solves: ['build-dashboards'] },
  { id: 'looker', name: 'Looker', solves: ['build-dashboards'] },
];
