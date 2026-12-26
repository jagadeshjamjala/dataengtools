import { numberPayments } from '../generate';
import type { Scenario } from '../lab';
import { dollars } from './format';

const DECEMBER = `SELECT SUM(p.amount)
FROM payments p
JOIN orders o ON o.order_id = p.order_id
WHERE p.status = 'succeeded'
  AND o.created_at >= '2026-12-01' AND o.created_at < '2027-01-01'`;

/** The dashboard's overstatement, in percent with one decimal, from the two brief numbers. */
export const overstatement = (finance: string, dashboard: string) => (((Number(dashboard) - Number(finance)) / Number(finance)) * 100).toFixed(1);

export const revenueTooHigh: Scenario = {
  id: 'revenue-too-high',
  title: 'Revenue is too high',
  level: 'junior',
  seed: 101,
  plant(w, r) {
    // About 6% of paid orders get a failed attempt, for the same amount, just before the payment that succeeded.
    for (const p of w.payments.filter((x) => x.status === 'succeeded')) {
      if (!r.chance(0.06)) continue;
      const created = w.orders[p.order_id - 1].created_at;
      w.payments.push({ payment_id: 0, order_id: p.order_id, status: 'failed', amount: p.amount, paid_at: created + r.int(0, (p.paid_at - created) / 1000 - 1) * 1000 });
    }
    numberPayments(w.payments);
  },
  views: [`CREATE VIEW fct_revenue AS
SELECT CAST(o.created_at AS DATE) AS order_date, SUM(p.amount) AS revenue
FROM orders o
JOIN payments p ON p.order_id = o.order_id
GROUP BY 1`],
  facts: { finance: DECEMBER, dashboard: "SELECT SUM(revenue) FROM fct_revenue WHERE order_date >= DATE '2026-12-01' AND order_date < DATE '2027-01-01'" },
  brief: (f) => `Finance's December revenue is ${dollars(f.finance)}. Our fct_revenue dashboard says ${dollars(f.dashboard)}, which is ${overstatement(f.finance, f.dashboard)}% higher. Which number is right, and why?`,
  task: 'Submit one query that returns the correct December 2026 revenue: the sum of succeeded payments for orders created in December (UTC).',
  answer: { type: 'value', referenceSql: DECEMBER, tolerance: 0.01 },
  followUp: { question: 'Why is fct_revenue too high?', options: ['STATUS_FILTER', 'FANOUT', 'DUP_LOAD', 'TIMEZONE'], answer: ['STATUS_FILTER'] },
  hints: [
    'Compare the number of payment rows with the number of orders.',
    'Look at the status column in payments.',
    'Only one of those statuses is money you received.',
  ],
  explanation: "fct_revenue adds up every payment row: failed attempts (cancelled orders, and the about 6% of orders whose first attempt failed) and refunds, as well as the payments that succeeded. Only 'succeeded' is money received. Filter on status = 'succeeded' in the view, and decide separately how refunds should show (as negative revenue, or as their own measure).",
  realTool: 'STATUS_FILTER',
};
