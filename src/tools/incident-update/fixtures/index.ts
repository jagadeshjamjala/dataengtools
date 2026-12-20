// An invented incident for tests and "Try an example". New York, across the DST change on 2026-03-08 (2:00 AM → 3:00 AM).
import { blankIncident, type Incident } from '../logic/incident';

export const EXAMPLE: Incident = {
  ...blankIncident('America/New_York'),
  title: "Sales dashboard shows yesterday's numbers",
  status: 'identified',
  severity: 'SEV2',
  problem: 'stale',
  assets: ['Daily Sales dashboard', 'Regional Revenue report'],
  audiences: ['Sales leadership', 'Finance'],
  dataRange: 'orders from Mar 7 onward',
  startedAt: '2026-03-08T01:30',
  detectedAt: '2026-03-08T07:15',
  workaround: 'Use the Finance extract from 9:00 AM instead',
  causeKnown: true,
  cause: 'A delayed source file from the order system',
  nextUpdate: '2026-03-08T13:00',
  owner: 'Data platform on-call',
  ticket: 'DATA-1234',
  timeline: [
    { at: '2026-03-08T07:15', text: 'Freshness check failed on daily_sales' },
    { at: '2026-03-08T01:30', text: 'Order file did not arrive' },
    { at: '2026-03-08T08:05', text: 'Cause found: the order file is late' },
  ],
};

export const RESOLVED: Incident = {
  ...EXAMPLE,
  status: 'resolved',
  resolvedAt: '2026-03-08T11:40',
  corrected: 'The late order file was loaded and both reports rebuilt',
  correctRange: 'All orders from Mar 7 onward are correct as of 11:40 AM',
  refresh: 'Refresh the dashboard in your browser; nobody needs to rerun anything',
  timeline: [...EXAMPLE.timeline, { at: '2026-03-08T11:40', text: 'Reports rebuilt and checked' }],
};
