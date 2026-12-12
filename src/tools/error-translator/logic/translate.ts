// Pure: pasted error text → known catalog entries, or an honest "not recognized" with what would help. No DOM.
import { catalog } from '../catalog';
import type { ErrorEntry, System } from '../catalog/types';

export type Match = { entry: ErrorEntry; line: string; details: [string, string][] };
export type Hints = { systems: System[]; errorLine: string | null };
export type Result = { matches: Match[]; hints: Hints | null };

const MAX_LINE = 300;
// Which system a log is from, for the "not recognized" answer. Bounded patterns only.
const SYSTEM_HINTS: [System, RegExp][] = [
  ['airflow', /\bairflow\b/i],
  ['dbt', /\bdbt\b/i],
  ['spark', /org\.apache\.spark|\bpyspark\b|\bSparkException\b/],
  ['snowflake', /\bsnowflake\b|SQL compilation error/i],
  ['postgres', /\bpostgres|\bpsycopg|\bSQLSTATE\b|^(?:ERROR|FATAL):\s/im],
  ['python', /Traceback \(most recent call last\)/],
];
const ERROR_LINE = /\b(?:[A-Z][A-Za-z]{0,60}(?:Error|Exception)|ERROR|FATAL|Failure|failed)\b/;

const lineAt = (text: string, i: number) => {
  const start = text.lastIndexOf('\n', i) + 1;
  const end = text.indexOf('\n', i);
  return text.slice(start, end < 0 ? undefined : end).trim().slice(0, MAX_LINE);
};

export function translate(text: string): Result {
  const matches: Match[] = [];
  for (const entry of catalog) {
    const m = entry.pattern.exec(text);
    if (!m) continue;
    const details = Object.entries(m.groups ?? {}).filter((kv): kv is [string, string] => kv[1] !== undefined);
    matches.push({ entry, line: lineAt(text, m.index), details });
  }
  matches.sort((a, b) => Number(!!a.entry.generic) - Number(!!b.entry.generic)); // stable: catalog order otherwise
  return { matches, hints: matches.every((m) => m.entry.generic) ? hints(text) : null };
}

function hints(text: string): Hints {
  const lines = text.split('\n');
  let errorLine: string | null = null;
  for (let i = lines.length - 1; i >= 0 && !errorLine; i--) if (ERROR_LINE.test(lines[i])) errorLine = lines[i].trim().slice(0, MAX_LINE);
  return { systems: SYSTEM_HINTS.filter(([, re]) => re.test(text)).map(([s]) => s), errorLine };
}

/** Markdown of the explanation only: the pasted log (and names in it) is never copied out. */
export function toMarkdown(r: Result): string {
  if (!r.matches.length) return '# Error not recognized\n\nNot in the catalog. Paste the first error line of the log, with its error code if it has one.';
  return r.matches
    .map(({ entry: e }) =>
      [
        `## ${e.title}`,
        e.meaning,
        '**Likely causes, and what would confirm each**',
        ...e.causes.map((c) => `- ${c.cause} Confirm: ${c.confirm}`),
        '**Steps**',
        ...e.steps.map((s, i) => `${i + 1}. ${s}`),
        '**Example fix**',
        '```\n' + e.fix + '\n```',
        `Docs: ${e.docs}`,
      ].join('\n\n'),
    )
    .join('\n\n');
}
