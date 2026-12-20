// A blameless postmortem outline in Markdown, prefilled from the incident. Pure.
import { duration, formatTime, PROBLEM_NAME, type Incident } from './incident';
import { sortedTimeline } from './render';

const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

export function postmortem(x: Incident): string {
  const t = (w: string) => (w ? formatTime(w, x.timeZone) : '_not recorded_');
  const lasted = x.startedAt && x.resolvedAt ? duration(x.startedAt, x.resolvedAt, x.timeZone) : undefined;
  const toDetect = x.startedAt && x.detectedAt ? duration(x.startedAt, x.detectedAt, x.timeZone) : undefined;
  const tl = sortedTimeline(x);
  return [
    `# Postmortem: [${x.severity}] ${x.title.trim()}`,
    '',
    '> Blameless: this review is about how our systems and processes let this happen, not about who did what. People acted on the information they had at the time.',
    '',
    '## Summary',
    `${PROBLEM_NAME[x.problem]}. ${x.corrected.trim() || '_What was corrected._'}`,
    '',
    '## Impact',
    `- **Who:** ${x.audiences.length ? x.audiences.join(', ') : '_teams affected_'}`,
    `- **What:** ${x.assets.length ? x.assets.join(', ') : '_reports, tables, extracts_'}`,
    `- **How long:** ${t(x.startedAt)} to ${t(x.resolvedAt)}${lasted ? ` (${lasted})` : ''}`,
    `- **Data range:** ${x.dataRange.trim() || '_which data was affected_'}`,
    '',
    '## Timeline',
    ...(tl.length ? tl.map((e) => `- ${t(e.at)}: ${e.text.trim()}`) : ['- _Add the key moments._']),
    '',
    '## Detection',
    `- **How we found out:** _alert, user report, check…_`,
    `- **Time to detect:** ${toDetect ?? '_from start to detection_'}`,
    '',
    '## Root cause',
    x.cause.trim() ? `${x.cause.trim()}` : '_What caused it._',
    '',
    '5 whys:',
    '1. Why? ',
    '2. Why? ',
    '3. Why? ',
    '4. Why? ',
    '5. Why? ',
    '',
    '## What went well',
    '- ',
    '',
    "## What didn't",
    '- ',
    '',
    '## Action items',
    '| Action | Owner | Due date | Ticket |',
    '|---|---|---|---|',
    `| | ${cell(x.owner.trim())} | | ${cell(x.ticket.trim())} |`,
    '',
  ].join('\n');
}
