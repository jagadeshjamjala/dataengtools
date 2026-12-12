// Invented tables (orders, customers) for each relationship type and the inflated-revenue case.
import { table } from '../../mismatch/fixtures/pairs';
import type { Cell } from '../../mismatch/logic/types';

const NAMES = ['Ava Patel', 'Liam Chen', 'Noah Garcia', 'Mia Johnson', 'Zoe Kim'];

/** 1:1: one profile row per customer. */
export const oneToOne = () => ({
  left: table('customers.csv', ['customer_id', 'name'], [1, 2, 3].map((i) => [String(i), NAMES[i]])),
  right: table('profiles.csv', ['customer_id', 'tier'], [1, 2, 3].map((i) => [String(i), i === 1 ? 'gold' : 'silver'])),
});

/** N:1: orders to customers, the normal lookup. */
export const manyToOne = () => ({
  left: table('orders.csv', ['order_id', 'customer_id', 'revenue'], [[101, 1], [102, 1], [103, 2], [104, 3]].map(([o, c]) => [String(o), String(c), '10.00'])),
  right: table('customers.csv', ['customer_id', 'name'], [1, 2, 3].map((i) => [String(i), NAMES[i]])),
});

/** 1:N: customers to their orders. */
export const oneToMany = () => ({
  left: table('customers.csv', ['customer_id', 'name'], [1, 2, 3].map((i) => [String(i), NAMES[i]])),
  right: table('orders.csv', ['order_id', 'customer_id'], [[101, 1], [102, 1], [103, 1], [104, 2]].map(([o, c]) => [String(o), String(c)])),
});

/** N:M: order lines to promotions, both repeating per product. */
export const manyToMany = () => ({
  left: table('order_lines.csv', ['line_id', 'product_id'], [[1, 'P1'], [2, 'P1'], [3, 'P2']].map(([l, p]) => [String(l), String(p)])),
  right: table('promotions.csv', ['promo_id', 'product_id'], [['X', 'P1'], ['Y', 'P1'], ['Z', 'P1'], ['W', 'P2']].map(([x, p]) => [x, p])),
});

/**
 * Inflated revenue: 100 orders of 25.00 each across 20 customers, joined to a customer table that keeps history:
 * customers 1-3 have 2 rows (old and new address), customer 4 has 3. One order has no customer id.
 */
export function inflatedRevenue() {
  const orders: Cell[][] = Array.from({ length: 100 }, (_, i) => [String(5000 + i), i === 99 ? null : String(1 + (i % 20)), '25.00']);
  const customers: Cell[][] = [];
  for (let c = 1; c <= 20; c++) {
    const versions = c <= 3 ? 2 : c === 4 ? 3 : 1;
    for (let v = 0; v < versions; v++) customers.push([String(c), NAMES[c % 5], `2025-0${1 + v}-01`, v === versions - 1 ? 'Y' : 'N']);
  }
  return {
    left: table('orders.csv', ['order_id', 'customer_id', 'revenue'], orders),
    right: table('customer_history.csv', ['customer_id', 'name', 'valid_from', 'is_current'], customers),
  };
}

/** The "Try an example" pair. */
export const examplePair = inflatedRevenue;
