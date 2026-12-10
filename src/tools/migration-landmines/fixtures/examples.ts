// Invented examples (customers, orders). No real employer or client SQL.
import type { Source } from '../rules/types';

export const examples: Record<Source, { sql: string; ddl: string }> = {
  teradata: {
    sql: `SEL c.customer_id,
    o.order_count / c.months_active AS orders_per_month,
    SUM(o.amount) OVER (PARTITION BY c.region ORDER BY o.order_dt) AS region_total,
    CAST(o.discount_pct AS INTEGER) AS discount
FROM customers c
JOIN orders o ON o.customer_id = c.customer_id
WHERE c.status = 'ACTIVE'   -- 7/2 in a comment is ignored
QUALIFY ROW_NUMBER() OVER (PARTITION BY c.customer_id ORDER BY o.shipped_dt) = 1;

SEL * FROM orders SAMPLE 100;`,
    ddl: `CREATE SET TABLE customers (
  customer_id INTEGER NOT NULL,
  region      VARCHAR(20),
  status      CHAR(10) NOT CASESPECIFIC,
  months_active INTEGER
) UNIQUE PRIMARY INDEX (customer_id);

CREATE MULTISET TABLE orders (
  customer_id INTEGER,
  order_count INTEGER,
  amount      DECIMAL(12,2),
  discount_pct DECIMAL(5,2),
  order_dt    DATE,
  shipped_dt  DATE
);`,
  },
  sqlserver: {
    sql: `SELECT TOP 10 c.customer_id,
       o.order_count / c.months_active AS orders_per_month,
       CONVERT(INT, o.discount_pct) AS discount,
       CONCAT(c.first_name, ' ', c.last_name) AS full_name,
       LEN(c.status) AS status_len,
       DATEDIFF(week, o.order_dt, o.shipped_dt) AS weeks_to_ship,
       DATEPART(weekday, o.order_dt) AS order_weekday
FROM [dbo].[customers] c WITH (NOLOCK)
JOIN [dbo].[orders] o ON o.customer_id = c.customer_id
WHERE c.status = 'ACTIVE'
ORDER BY o.shipped_dt;`,
    ddl: `CREATE TABLE customers (
  customer_id INT PRIMARY KEY,
  first_name  NVARCHAR(50),
  last_name   NVARCHAR(50),
  status      CHAR(10) COLLATE SQL_Latin1_General_CP1_CI_AS,
  months_active INT
);

CREATE TABLE orders (
  customer_id INT,
  order_count INT,
  discount_pct DECIMAL(5,2),
  order_dt DATE,
  shipped_dt DATE
);`,
  },
};
