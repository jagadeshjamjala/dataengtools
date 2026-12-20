// One incident → an update per audience and channel. Templates and rules only: no AI. Pure.
import { duration, formatTime, problems, STATUS_NAME, type Incident, type Problem } from './incident';

export const AUDIENCES = ['leadership', 'business', 'engineering'] as const;
export type Audience = (typeof AUDIENCES)[number];
export const AUDIENCE_NAME: Record<Audience, string> = { leadership: 'Leadership', business: 'Business users', engineering: 'Engineering' };
export const CHANNELS = ['slack', 'email', 'plain'] as const;
export type Channel = (typeof CHANNELS)[number];
export const CHANNEL_NAME: Record<Channel, string> = { slack: 'Slack', email: 'Email', plain: 'Plain text' };

type Line = { label?: string; text?: string; items?: string[] };
type Doc = { title: string; lines: Line[] };
export type Output = { subject?: string; body: string } | { blocked: string[] };

// What is wrong, in plain words, as "<assets> <phrase>".
const PHRASE: Record<Problem, string> = {
  stale: 'show out-of-date numbers',
  missing: 'are missing data',
  wrong: 'show incorrect numbers',
  duplicated: 'count some records more than once',
  delayed: 'are late to update',
  down: "aren't updating (the job that feeds them has stopped)",
};
const NOT_TRUST: Record<Problem, string> = {
  stale: "Don't rely on them for current numbers",
  missing: "Don't rely on totals or counts from them",
  wrong: "Don't use these numbers",
  duplicated: "Don't rely on totals or counts from them",
  delayed: "Don't rely on them for the latest numbers",
  down: "Don't rely on them for anything newer than their last update",
};
const STATUS_LINE: Record<Incident['status'], string> = {
  investigating: "We're investigating.",
  identified: "We've found the cause and are fixing it.",
  monitoring: "A fix is in place and we're watching to confirm it holds.",
  resolved: 'Resolved.',
};

const list = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
const sentence = (s: string) => { const t = s.trim(); return t && !/[.!?]$/.test(t) ? `${t}.` : t; };

function doc(x: Incident, a: Audience): Doc {
  const t = (w: string) => formatTime(w, x.timeZone);
  const assets = x.assets.length ? list(x.assets) : 'Some reports';
  const resolved = x.status === 'resolved';
  const title = `[${x.severity}] ${x.title.trim()}${a === 'leadership' ? ` (${STATUS_NAME[x.status]})` : ''}`;
  const L: Line[] = [];
  const next = () => {
    if (resolved) return;
    if (x.eta) L.push({ label: 'Expected fix', text: `${t(x.eta)} (an estimate)` });
    L.push({ label: 'Next update', text: `by ${t(x.nextUpdate)}` });
  };
  const cause = () => (x.causeKnown && x.cause.trim() ? sentence(x.cause) : x.causeKnown ? 'Known; details to follow.' : 'Not yet known.');

  if (a === 'leadership') {
    const since = x.startedAt ? ` since ${t(x.startedAt)}` : '';
    const who = x.audiences.length ? `, affecting ${list(x.audiences)}` : '';
    if (resolved) {
      const took = x.startedAt && x.resolvedAt ? duration(x.startedAt, x.resolvedAt, x.timeZone) : undefined;
      L.push({ label: 'Impact', text: `${assets} ${PHRASE[x.problem].replace(/^show /, 'showed ').replace(/^are /, 'were ').replace(/^count /, 'counted ').replace(/^aren't/, "weren't")}${who}${took ? ` for ${took}` : ''}.` });
      L.push({ label: 'Now', text: `Fixed. ${sentence(x.correctRange)}` });
      if (x.decision.trim()) L.push({ label: 'Decision needed', text: sentence(x.decision) });
      L.push({ label: 'Action', text: sentence(x.refresh) });
    } else {
      L.push({ label: 'Impact', text: `${assets} ${PHRASE[x.problem]}${who}${since}. ${STATUS_LINE[x.status]}` });
      if (x.decision.trim()) L.push({ label: 'Decision needed', text: sentence(x.decision) });
      next();
    }
    return { title, lines: L };
  }

  L.push({ label: 'Status', text: STATUS_NAME[x.status] });
  if (a === 'engineering') L.push({ label: 'Severity', text: `${x.severity}: ${x.severityDefs[x.severity]}` });
  L.push(x.assets.length ? { label: "What's affected", text: list(x.assets) } : { label: "What's affected", text: 'Being confirmed.' });
  if (x.audiences.length) L.push({ label: "Who's affected", text: list(x.audiences) });
  if (x.dataRange.trim()) L.push({ label: 'Data affected', text: x.dataRange.trim() });

  if (a === 'business') {
    if (resolved) {
      L.push({ label: 'What was fixed', text: sentence(x.corrected) });
      L.push({ label: 'Correct now', text: sentence(x.correctRange) });
      L.push({ label: 'What you need to do', text: sentence(x.refresh) });
    } else {
      L.push({ label: 'What to do', text: `${NOT_TRUST[x.problem]} until this is fixed.${x.workaround.trim() ? ` ${sentence(x.workaround)}` : ''}` });
      L.push({ label: 'Cause', text: cause() });
      next();
    }
    return { title, lines: L };
  }

  // Engineering: everything, with the timeline.
  L.push({ label: 'Problem', text: `${{ stale: 'Stale', missing: 'Missing', wrong: 'Wrong', duplicated: 'Duplicated', delayed: 'Delayed', down: 'Pipeline down' }[x.problem]}${x.problem === 'down' ? '' : ' data'}` });
  if (x.startedAt) L.push({ label: 'Started', text: t(x.startedAt) });
  if (x.detectedAt) L.push({ label: 'Detected', text: `${t(x.detectedAt)}${x.startedAt ? ` (${duration(x.startedAt, x.detectedAt, x.timeZone) ?? '?'} after it started)` : ''}` });
  L.push({ label: 'Cause', text: cause() });
  if (x.workaround.trim()) L.push({ label: 'Workaround', text: sentence(x.workaround) });
  if (resolved) {
    if (x.resolvedAt) L.push({ label: 'Resolved', text: t(x.resolvedAt) });
    L.push({ label: 'Corrected', text: sentence(x.corrected) });
    L.push({ label: 'Correct now', text: sentence(x.correctRange) });
    L.push({ label: 'Rerun / refresh', text: sentence(x.refresh) });
  }
  next();
  if (x.owner.trim()) L.push({ label: 'Owner', text: x.owner.trim() });
  if (x.ticket.trim()) L.push({ label: 'Ticket', text: x.ticket.trim() });
  const tl = sortedTimeline(x);
  if (tl.length) L.push({ label: 'Timeline', items: tl.map((e) => `${t(e.at)}: ${e.text.trim()}`) });
  return { title, lines: L };
}

export const sortedTimeline = (x: Incident) => [...x.timeline].filter((e) => e.text.trim()).sort((a, b) => a.at.localeCompare(b.at));

// Slack treats &, < and > as control characters (<!channel>, <url|text>): escape them so pasted text stays text.
// https://api.slack.com/reference/surfaces/formatting#escaping
const slackEscape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function render(x: Incident, a: Audience, c: Channel): Output {
  const blocked = problems(x);
  if (blocked.length) return { blocked };
  const d = doc(x, a);
  if (c === 'slack') {
    const e = slackEscape;
    const body = [`*${e(d.title)}*`, ...d.lines.map((l) => (l.items ? `*${e(l.label!)}:*\n${l.items.map((i) => `• ${e(i)}`).join('\n')}` : `*${e(l.label!)}:* ${e(l.text ?? '')}`))];
    return { body: body.join('\n') };
  }
  const lines = d.lines.map((l) => (l.items ? `${l.label}:\n${l.items.map((i) => `- ${i}`).join('\n')}` : `${l.label}: ${l.text}`));
  if (c === 'email') return { subject: d.title, body: lines.join('\n') };
  return { body: [d.title, ...lines].join('\n') };
}

