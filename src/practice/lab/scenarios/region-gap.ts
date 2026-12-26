import type { Scenario } from '../lab';
import { dollars } from './format';

const Q4 = "o.status = 'completed' AND o.created_at >= '2026-10-01' AND o.created_at < '2027-01-01'";
const BY_REGION = `SELECT COALESCE(d.region, 'Unknown') AS region, SUM(o.amount) AS revenue
FROM orders o
LEFT JOIN customer_dim d
  ON d.customer_id = o.customer_id
 AND CAST(o.created_at AS DATE) >= d.valid_from
 AND (CAST(o.created_at AS DATE) <= d.valid_to OR d.valid_to IS NULL)
WHERE ${Q4}
GROUP BY 1`;

export const regionGap: Scenario = {
  id: 'region-gap',
  title: "Revenue by region doesn't add up",
  level: 'senior',
  seed: 303,
  plant(w) {
    // The dimension load never picked up the wholesale café accounts.
    w.customer_dim = w.customer_dim.filter((d) => !w.wholesale.has(d.customer_id));
  },
  views: [`CREATE VIEW rev_by_region AS
SELECT d.region, SUM(o.amount) AS revenue
FROM orders o
JOIN customer_dim d ON o.customer_id = d.customer_id
WHERE ${Q4}
GROUP BY d.region`],
  facts: { byRegion: 'SELECT SUM(revenue) FROM rev_by_region', total: `SELECT SUM(o.amount) FROM orders o WHERE ${Q4}` },
  brief: (f) => `Q4 revenue by region (rev_by_region) totals ${dollars(f.byRegion)}. Q4 total revenue is ${dollars(f.total)}. Someone said "it's close enough." It isn't: two things are wrong.`,
  task: "Submit (region, revenue) for Q4 2026: orders created Oct 1 – Dec 31 (UTC) with status 'completed', each in its customer's region on the order date. Customers with no region go in 'Unknown'.",
  answer: { type: 'resultSet', referenceSql: BY_REGION, tolerance: 0.01 },
  followUp: { question: 'Which two problems does rev_by_region have? Pick two.', options: ['SCD_HISTORY', 'LEFT_TO_INNER', 'FANOUT', 'DUP_LOAD', 'TIMEZONE', 'DATE_BOUNDARY'], answer: ['SCD_HISTORY', 'LEFT_TO_INNER'] },
  hints: [
    'Count how many dimension rows match each order.',
    'Now count orders that match no dimension row.',
    'Join on the date range, and keep unmatched orders.',
  ],
  explanation: "Two problems pull in opposite directions, so the total looks nearly right. About 300 customers moved region in 2026 and have two rows in customer_dim: joining on customer_id alone matches both, so their orders count in both regions. About 80 wholesale accounts have no dimension row at all, and the inner join drops their orders. Join to the row valid on the order date, and use a LEFT JOIN with COALESCE(region, 'Unknown') so nothing disappears.",
  realTool: 'SCD_HISTORY',
};
