// Invented orders table before and after a release (see the registry sample: amount loses a decimal place).
export const BASELINE = `CREATE TABLE sales.orders (
  order_id     BIGINT PRIMARY KEY,
  customer_id  INTEGER NOT NULL,
  order_date   DATE NOT NULL,
  status       VARCHAR(20),
  amount       NUMERIC(12,2) NOT NULL,
  discount     NUMERIC(5,2),
  note         VARCHAR(500),
  created_at   TIMESTAMP
);`;

export const INCOMING = `CREATE TABLE sales.orders (
  order_id     BIGINT PRIMARY KEY,
  cust_id      INTEGER NOT NULL,
  order_date   TIMESTAMP NOT NULL,
  status       VARCHAR(10) NOT NULL,
  amount       NUMERIC(10,1) NOT NULL,
  discount     NUMERIC(7,2),
  created_at   TIMESTAMPTZ,
  channel      VARCHAR(20) DEFAULT 'web'
);`;

export const USAGE = `SELECT customer_id, SUM(amount) AS revenue
FROM sales.orders
WHERE status = 'shipped'
GROUP BY customer_id;`;
