import { DAY, YEAR_START } from '../generate';
import type { Scenario } from '../lab';

const MISSING = `SELECT d.count_date, o.n - d.order_count AS missing_orders
FROM daily_order_counts d
JOIN (SELECT CAST(created_at AS DATE) AS day, COUNT(*) AS n FROM orders GROUP BY 1) o ON o.day = d.count_date
WHERE o.n > d.order_count`;

export const lateCounts: Scenario = {
  id: 'late-counts',
  title: "Yesterday's count was low, then fixed itself",
  level: 'mid',
  seed: 202,
  plant(w, r) {
    // About 40 days (4 of them in November) get a batch of orders ingested 3–30 hours late.
    const days = new Set<number>();
    while (days.size < 4) days.add(r.int(304, 333));
    while (days.size < 40) days.add(r.int(0, 364));
    for (const d of days) {
      const start = YEAR_START + d * DAY;
      const today = w.orders.filter((o) => o.created_at >= start && o.created_at < start + DAY);
      const size = Math.min(today.length, r.int(15, 40));
      const from = r.int(0, today.length - size);
      for (const o of today.slice(from, from + size)) o.ingested_at = o.created_at + r.int(3 * 3600, 30 * 3600) * 1000;
    }
  },
  views: [],
  facts: {},
  brief: () => "The ops team says some daily counts in daily_order_counts were wrong last month, but when they check orders now everything looks fine. Find every day the snapshot is wrong.",
  task: 'Submit a query returning (count_date, missing_orders) for every undercounted day in 2026: one row per day, with how many orders the snapshot missed.',
  answer: { type: 'resultSet', referenceSql: MISSING, tolerance: 0 },
  followUp: { question: 'Why were those days low?', options: ['LATE_DATA', 'TIMEZONE', 'DUP_LOAD', 'DATE_BOUNDARY'], answer: ['LATE_DATA'] },
  hints: [
    'Recount orders per day from orders and compare.',
    "Which orders arrived after their day's snapshot was built?",
    'Compare ingested_at with built_at.',
  ],
  explanation: 'The nightly job builds each day\'s count at 02:00 UTC from the orders ingested by then. On these days a batch of orders arrived 3–30 hours late: they are in orders now, so a recount looks fine, but the snapshot was never rebuilt. Fix the job by rebuilding the last N days on every run (a lookback window longer than the latest data you expect), and repair the past days once with a backfill; Backfill Planner chunks that rerun and writes the commands.',
  realTool: 'LATE_DATA',
};
