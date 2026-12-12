// Pre-fill the form from pasted text (a backfill command or two dates). Pure; the result is only a suggestion.
import { addDays, isValidYmd, toDays } from './dates';
import type { Inputs } from './plan';

export function fromPaste(text: string): Partial<Inputs> {
  const out: Partial<Inputs> = {};
  const dates = [...new Set(text.match(/\b\d{4}-\d{2}-\d{2}\b/g) ?? [])].filter(isValidYmd);
  if (/\bairflow\s+backfill\s+create\b/.test(text)) out.output = 'airflow3';
  else if (/\bairflow\b[^\n]*\bbackfill\b/.test(text)) out.output = 'airflow2';
  else if (/\bdbt\s+(run|build)\b/.test(text)) out.output = 'dbt';

  const job =
    /--dag-id[= ]+([A-Za-z0-9_][A-Za-z0-9_.-]*)/.exec(text)?.[1] ??
    /(?:--select|\s-s)[= ]+([A-Za-z0-9_][A-Za-z0-9_.+:/*-]*)/.exec(out.output === 'dbt' ? text : '')?.[1] ??
    (out.output === 'airflow2' ? text.trim().split(/\s+/).filter((w) => !w.startsWith('-') && !isValidYmd(w)).at(-1) : undefined);
  if (job && !['backfill', 'dags', 'airflow'].includes(job)) out.job = job;

  if (dates.length >= 2) {
    const [a, b] = [dates[0], dates[1]].sort((x, y) => toDays(x) - toDays(y));
    out.start = a;
    // Airflow end dates are inclusive (the last day); this form's end is exclusive.
    out.end = out.output === 'airflow2' || out.output === 'airflow3' ? addDays(b, 1) : b;
  }
  return out;
}
