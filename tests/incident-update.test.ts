import { describe, expect, test } from 'vitest';
import { duration, formatTime, problems, STATUSES, type Incident } from '../src/tools/incident-update/logic/incident';
import { AUDIENCES, CHANNELS, render, type Audience } from '../src/tools/incident-update/logic/render';
import { hints } from '../src/tools/incident-update/logic/checks';
import { postmortem } from '../src/tools/incident-update/logic/postmortem';
import { fromFile, toFile } from '../src/tools/incident-update/logic/file';
import { EXAMPLE, RESOLVED } from '../src/tools/incident-update/fixtures';

const body = (x: Incident, a: Audience, c: (typeof CHANNELS)[number] = 'plain') => {
  const o = render(x, a, c);
  if ('blocked' in o) throw new Error(o.blocked.join(' '));
  return (o.subject ? `${o.subject}\n` : '') + o.body;
};

describe('every status × audience × channel', () => {
  for (const status of STATUSES) for (const a of AUDIENCES) for (const c of CHANNELS) {
    test(`${status} / ${a} / ${c}`, () => {
      const x = status === 'resolved' ? RESOLVED : { ...EXAMPLE, status };
      expect(body(x, a, c)).toMatchSnapshot();
    });
  }

  test("the brief's example: business users, Slack, Identified", () => {
    expect(body(EXAMPLE, 'business', 'slack')).toBe([
      "*[SEV2] Sales dashboard shows yesterday's numbers*",
      '*Status:* Identified',
      "*What's affected:* Daily Sales dashboard and Regional Revenue report",
      "*Who's affected:* Sales leadership and Finance",
      '*Data affected:* orders from Mar 7 onward',
      "*What to do:* Don't rely on them for current numbers until this is fixed. Use the Finance extract from 9:00 AM instead.",
      '*Cause:* A delayed source file from the order system.',
      '*Next update:* by Mar 8, 1:00 PM EDT (17:00 UTC)',
    ].join('\n'));
  });
});

describe('next update and resolved', () => {
  test('missing "next update" blocks every status but Resolved, with a clear message', () => {
    for (const status of STATUSES.filter((s) => s !== 'resolved')) {
      const o = render({ ...EXAMPLE, status, nextUpdate: '' }, 'business', 'slack');
      expect(o).toEqual({ blocked: [expect.stringMatching(/^Set "Next update by"/)] });
    }
    expect(render({ ...RESOLVED, nextUpdate: '' }, 'business', 'slack')).not.toHaveProperty('blocked');
  });

  test('Resolved must say what was corrected, the range now correct, and whether to rerun or refresh', () => {
    expect(problems({ ...RESOLVED, corrected: '', correctRange: ' ', refresh: '' })).toHaveLength(3);
    for (const a of AUDIENCES) {
      const b = body(RESOLVED, a);
      expect(b, a).toContain('All orders from Mar 7 onward are correct');
      expect(b, a).toContain('nobody needs to rerun anything');
      expect(b, a).not.toContain('Next update');
    }
    expect(body(RESOLVED, 'business')).toContain('The late order file was loaded');
  });

  test('no ETA: says "Next update by", never an expected time; with an ETA it is marked an estimate', () => {
    for (const a of AUDIENCES) {
      expect(body(EXAMPLE, a)).toContain('Next update: by');
      expect(body(EXAMPLE, a)).not.toMatch(/expected|ETA|fixed by/i);
    }
    expect(body({ ...EXAMPLE, eta: '2026-03-08T12:00' }, 'business')).toContain('Expected fix: Mar 8, 12:00 PM EDT (16:00 UTC) (an estimate)');
  });
});

describe('times', () => {
  test('across the DST change in New York (Mar 8, 2026)', () => {
    expect(formatTime('2026-03-08T01:30', 'America/New_York')).toBe('Mar 8, 1:30 AM EST (06:30 UTC)');
    expect(formatTime('2026-03-08T03:30', 'America/New_York')).toBe('Mar 8, 3:30 AM EDT (07:30 UTC)');
    expect(formatTime('2026-03-08T13:00', 'America/New_York')).toBe('Mar 8, 1:00 PM EDT (17:00 UTC)');
    expect(formatTime('2026-03-07T13:00', 'America/New_York')).toBe('Mar 7, 1:00 PM EST (18:00 UTC)');
    expect(formatTime('2026-03-08T22:30', 'America/New_York')).toBe('Mar 8, 10:30 PM EDT (Mar 9 02:30 UTC)');
    expect(duration('2026-03-08T01:30', '2026-03-08T03:30', 'America/New_York')).toBe('1 h'); // the clock skipped an hour
    expect(formatTime('2026-03-08T13:00', 'UTC')).toBe('Mar 8, 13:00 UTC');
  });

  test('every time in every update shows the chosen zone and UTC', () => {
    for (const x of [EXAMPLE, RESOLVED, { ...EXAMPLE, eta: '2026-03-08T12:00' }]) for (const a of AUDIENCES) {
      for (const m of body(x, a).matchAll(/\b\d{1,2}:\d{2} [AP]M [A-Z]{2,5}\b(.{0,24})/g)) expect(m[1], m[0]).toMatch(/^ \((?:\w{3} \d{1,2} )?\d{2}:\d{2} UTC\)/);
    }
  });
});

describe('wording checks', () => {
  const words = (text: string, a: Audience) => hints({ ...EXAMPLE, cause: text }, a).map((h) => `${h.kind}:${h.found.toLowerCase()}`);

  test.each([
    ['The DAG failed', 'dag'], ['An upstream file was late', 'upstream'], ['The merge was not idempotent', 'idempotent'],
    ['We need a backfill', 'backfill'], ['One partition was empty', 'partition'], ['A schema change', 'schema'],
    ['NULLs in the key', 'nulls'], ['The ETL job failed', 'etl'],
  ])('jargon fires for business users and leadership-visible fields: %s', (text, word) => {
    expect(words(text, 'business')).toContain(`jargon:${word}`);
  });

  test('jargon: never for engineering; never inside other words', () => {
    expect(words('One partition was empty after the backfill', 'engineering')).toEqual([]);
    expect(words('Partitioned folders, a merger, nullify, upstreaming', 'business')).toEqual([]);
    expect(hints({ ...EXAMPLE, decision: 'Approve a backfill?' }, 'leadership').map((h) => h.found)).toEqual(['backfill']);
    expect(hints({ ...EXAMPLE, workaround: 'partition' }, 'leadership')).toEqual([]); // not in the leadership update
  });

  test.each(['The finance team broke the export', 'Someone forgot to rotate the key', 'It was user error', "It was Dana's fault", 'A careless change'])('blame fires for every audience, in the fields it sees: %s', (text) => {
    for (const a of ['business', 'engineering'] as const) expect(words(text, a), a).toEqual(expect.arrayContaining([expect.stringMatching(/^blame:/)]));
    expect(hints({ ...EXAMPLE, decision: text }, 'leadership').map((h) => h.kind)).toContain('blame');
    expect(words(text, 'leadership')).toEqual([]); // leaders don't see the cause
  });

  test.each(['A config change stopped the load', 'The team fixed the export', 'An error in the user table', 'Error handling fault tolerance'])('blame stays quiet: %s', (text) => {
    expect(words(text, 'business').filter((w) => w.startsWith('blame'))).toEqual([]);
  });
});

test('Slack: pasted text cannot ping a channel or make a link', () => {
  const b = body({ ...EXAMPLE, title: '<!channel> look <https://x.example|here> & now' }, 'business', 'slack');
  expect(b).toContain('&lt;!channel&gt; look &lt;https://x.example|here&gt; &amp; now');
  expect(b).not.toContain('<!channel>');
});

test('postmortem: blameless note, impact, sorted timeline, 5 whys, action items', () => {
  const md = postmortem(RESOLVED);
  expect(md).toMatch(/^# Postmortem: \[SEV2\]/);
  expect(md).toContain('> Blameless');
  expect(md).toContain('- **How long:** Mar 8, 1:30 AM EST (06:30 UTC) to Mar 8, 11:40 AM EDT (15:40 UTC) (9 h 10 min)');
  expect(md).toContain('- **Time to detect:** 4 h 45 min');
  const tl = md.split('## Timeline')[1].split('##')[0];
  expect(tl.indexOf('Order file did not arrive')).toBeLessThan(tl.indexOf('Freshness check failed'));
  expect(md).toContain('| Action | Owner | Due date | Ticket |');
  expect(md).toContain('5. Why?');
});

describe('download and open', () => {
  test('round trip is lossless', () => {
    for (const x of [EXAMPLE, RESOLVED, { ...RESOLVED, severityDefs: { SEV1: 'a', SEV2: 'b', SEV3: 'c' }, causeKnown: false }]) expect(fromFile(toFile(x))).toEqual(x);
  });

  test('anything else is refused with a message, nothing loaded', () => {
    expect(fromFile('not json')).toEqual({ error: "This file isn't valid JSON." });
    expect(fromFile('{"format":"other"}')).toHaveProperty('error');
    expect(fromFile(JSON.stringify({ format: 'dataengtools.incident/1', incident: { status: 'on fire' } }))).toEqual({ error: expect.stringContaining('status') });
    expect(fromFile(JSON.stringify({ format: 'dataengtools.incident/1', incident: { assets: [1] } }))).toHaveProperty('error');
    expect(fromFile(JSON.stringify({ format: 'dataengtools.incident/1', incident: { title: 'x'.repeat(6000) } }))).toHaveProperty('error');
    expect(fromFile('x'.repeat(1024 * 1024 + 1))).toHaveProperty('error');
    const extra = fromFile(JSON.stringify({ format: 'dataengtools.incident/1', incident: { title: 'T', __proto__x: 1, evil: '<script>' } }));
    expect(extra).not.toHaveProperty('evil');
  });
});
