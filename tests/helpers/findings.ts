// Checks a "Findings (JSON)" file against the shared InvestigationFinding shape (src/lib/findings.ts).
import { expect } from 'vitest';
import { FINDINGS_FORMAT } from '../../src/lib/findings';

export function expectFindingsFile(json: string, tool: string) {
  const f = JSON.parse(json);
  expect(f).toMatchObject({ format: FINDINGS_FORMAT, tool });
  expect(new Set(f.findings.map((x: { id: string }) => x.id)).size).toBe(f.findings.length);
  for (const x of f.findings) {
    expect(x.toolId).toBe(tool);
    expect(['critical', 'high', 'medium', 'low', 'info']).toContain(x.severity);
    expect(['confirmed', 'suspected', 'not_evaluated']).toContain(x.status);
    expect(typeof x.ruleId).toBe('string');
    expect(x.title && x.description).toBeTruthy();
    for (const k of ['evidence', 'possibleCauses', 'potentialImpact', 'recommendations']) expect(Array.isArray(x[k])).toBe(true);
  }
  return f.findings as { ruleId: string; status: string; severity: string }[];
}
