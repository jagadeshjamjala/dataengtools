import type { Assertion } from '../logic/assert';

// An invented revenue query with several classic traps, and the tables it reads.
export const EXAMPLE_SQL = `WITH january AS (
  SELECT * FROM orders
  WHERE order_ts BETWEEN '2026-01-01' AND '2026-01-31'
    AND status = 'paid' OR status = 'shipped'
)
SELECT c.region,
       SUM(j.amount) AS revenue,
       COUNT(*) AS order_count
FROM january j
LEFT JOIN customers c ON j.customer_id = c.customer_id
WHERE c.region = 'EU'
  AND j.customer_id NOT IN (SELECT customer_id FROM blocked_customers)
GROUP BY c.region
ORDER BY revenue DESC
LIMIT 1`;

export const EXAMPLE_DDL = `CREATE TABLE orders (
  order_id    INTEGER,
  customer_id INTEGER,
  order_ts    TIMESTAMP,
  status      VARCHAR(20),
  amount      DECIMAL(12,2)
);
CREATE TABLE customers (customer_id INTEGER, region VARCHAR(10));
CREATE TABLE blocked_customers (customer_id INTEGER);`;

/** What the example query must do: the EU always has a revenue row, and revenue is never NULL. */
export const EXAMPLE_ASSERTIONS: Assertion[] = [
  { id: 1, kind: 'row_count', min: 1 },
  { id: 2, kind: 'not_null', column: 'revenue' },
];
