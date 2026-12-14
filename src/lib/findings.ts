// The spec's shared InvestigationFinding (section 7): one shape for the findings of the investigation tools, so a
// findings file from any of them reads the same way. Evidence holds positions and counts, never cell values. Pure.

export type Evidence = {
  record?: number; // data record, 1-based (0 = header)
  line?: number;
  endLine?: number;
  byte?: number;
  rows?: number[]; // first affected data rows, 1-based
  column?: string;
  count?: number;
  checked?: number;
  expected?: number; // e.g. fields expected / found in a record
  actual?: number;
};

export type InvestigationFinding = {
  id: string;
  toolId: string;
  ruleId: string;
  severity: 'critical' | 'high' | 'medium' | 'low' | 'info';
  status: 'confirmed' | 'suspected' | 'not_evaluated';
  title: string;
  description: string;
  datasetId?: string;
  column?: string;
  affectedRecordCount?: number;
  evidence: Evidence[];
  // The tools explain causes and impact together in `description`; these stay empty rather than split by guesswork.
  possibleCauses: string[];
  potentialImpact: string[];
  recommendations: string[];
  limitations?: string[];
};

type Draft = Omit<InvestigationFinding, 'id' | 'toolId' | 'possibleCauses' | 'potentialImpact'> & Partial<Pick<InvestigationFinding, 'possibleCauses' | 'potentialImpact'>>;

/** Numbers the findings per tool and fills the fields every tool shares. */
export const finish = (toolId: string, drafts: Draft[]): InvestigationFinding[] =>
  drafts.map((d, i) => ({ id: `${toolId}-${i + 1}`, toolId, possibleCauses: [], potentialImpact: [], ...d }));

export const FINDINGS_FORMAT = 'dataengtools.findings/1';

/** The "Findings (JSON)" file: the shared findings plus the tool's own summary (counts and names only). */
export const findingsJson = (toolId: string, findings: InvestigationFinding[], summary: object = {}) =>
  JSON.stringify({ format: FINDINGS_FORMAT, tool: toolId, summary, findings }, null, 2);
