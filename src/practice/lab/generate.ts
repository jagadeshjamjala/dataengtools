// Northwind Coffee Supply (invented): a small warehouse for calendar year 2026, generated from a seed so every user
// gets the same data. Pure TypeScript; each scenario then plants its problem with plant() before it is loaded.

/** mulberry32: a tiny seeded PRNG. Same seed, same sequence, in every browser and in Node. */
export function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1)); // inclusive
  return { next, int, pick: <T,>(xs: readonly T[]) => xs[Math.floor(next() * xs.length)], chance: (p: number) => next() < p };
}
export type Rng = ReturnType<typeof rng>;

export const DAY = 86_400_000;
export const YEAR_START = Date.UTC(2026, 0, 1);
export const REGIONS = ['East', 'West', 'North', 'South'] as const;

export type Customer = { customer_id: number; name: string; email: string; city: string; signup_date: number };
export type DimRow = { customer_id: number; region: string; valid_from: number; valid_to: number | null; is_current: boolean };
export type Order = { order_id: number; customer_id: number; created_at: number; ingested_at: number; status: 'completed' | 'cancelled' | 'returned'; amount: number };
export type Payment = { payment_id: number; order_id: number; status: 'succeeded' | 'failed' | 'refunded'; amount: number; paid_at: number };
/** Times are UTC epoch milliseconds, dates are UTC midnights, amounts are cents. */
export type Warehouse = {
  customers: Customer[]; customer_dim: DimRow[]; orders: Order[]; payments: Payment[];
  movers: Set<number>; // customers who changed region during 2026 (two dimension rows)
  wholesale: Set<number>; // café accounts: order 3× as often as anyone else
};

const FIRST = ['Asha', 'Ben', 'Chen', 'Dara', 'Eli', 'Farah', 'Gus', 'Hana', 'Ivo', 'Jun', 'Kemi', 'Lars', 'Mina', 'Noor', 'Omar', 'Pia', 'Quinn', 'Rosa', 'Sami', 'Tess', 'Uma', 'Vik', 'Wren', 'Yara', 'Zed'];
const LAST = ['Abbott', 'Baker', 'Cruz', 'Diaz', 'Evans', 'Fox', 'Gray', 'Hale', 'Ito', 'Jones', 'Khan', 'Lopez', 'Moss', 'Nash', 'Owens', 'Park', 'Reyes', 'Shaw', 'Tran', 'Vance', 'Webb', 'Young'];
const CITIES = ['Boston', 'Denver', 'Austin', 'Portland', 'Chicago', 'Atlanta', 'Seattle', 'Phoenix', 'Raleigh', 'Omaha'];

export const N_CUSTOMERS = 2000;
export const N_ORDERS = 20_000;
export const N_MOVERS = 300;
export const N_WHOLESALE = 80;

export function generate(seed: number): Warehouse {
  const r = rng(seed);
  const ids = Array.from({ length: N_CUSTOMERS }, (_, i) => i + 1);
  // Fisher–Yates, so movers and wholesale accounts are distinct random customers.
  for (let i = ids.length - 1; i > 0; i--) { const j = r.int(0, i); [ids[i], ids[j]] = [ids[j], ids[i]]; }
  const movers = new Set(ids.slice(0, N_MOVERS));
  const wholesale = new Set(ids.slice(N_MOVERS, N_MOVERS + N_WHOLESALE));

  const customers: Customer[] = [];
  const customer_dim: DimRow[] = [];
  const firstDay = Date.UTC(2023, 0, 1), lastDay = Date.UTC(2025, 11, 31); // everyone signed up before 2026
  for (let id = 1; id <= N_CUSTOMERS; id++) {
    const first = r.pick(FIRST), last = r.pick(LAST);
    const signup = firstDay + r.int(0, (lastDay - firstDay) / DAY) * DAY;
    customers.push({ customer_id: id, name: `${first} ${last}`, email: `${first}.${last}${id}@example.com`.toLowerCase(), city: r.pick(CITIES), signup_date: signup });
    const region = r.pick(REGIONS);
    if (movers.has(id)) {
      const moved = Date.UTC(2026, 1, 1) + r.int(0, 302) * DAY; // Feb 1 – Nov 30
      customer_dim.push({ customer_id: id, region, valid_from: signup, valid_to: moved - DAY, is_current: false });
      customer_dim.push({ customer_id: id, region: r.pick(REGIONS.filter((x) => x !== region)), valid_from: moved, valid_to: null, is_current: true });
    } else customer_dim.push({ customer_id: id, region, valid_from: signup, valid_to: null, is_current: true });
  }

  // Weighted customer pick: wholesale accounts count 3 times.
  const pool = Array.from({ length: N_CUSTOMERS }, (_, i) => i + 1).flatMap((id) => (wholesale.has(id) ? [id, id, id] : [id]));
  const times = Array.from({ length: N_ORDERS }, () => YEAR_START + r.int(0, 365 * DAY - 1)).sort((a, b) => a - b);
  const orders: Order[] = times.map((created_at, i) => {
    const s = r.next();
    return {
      order_id: i + 1, customer_id: r.pick(pool), created_at, ingested_at: created_at + r.int(60, 2400) * 1000,
      status: s < 0.9 ? 'completed' : s < 0.96 ? 'cancelled' : 'returned', amount: r.int(500, 30_000),
    };
  });

  const payments: Payment[] = [];
  for (const o of orders) {
    const paid = o.created_at + r.int(5, 300) * 1000;
    if (o.status === 'cancelled') { payments.push({ payment_id: 0, order_id: o.order_id, status: 'failed', amount: o.amount, paid_at: paid }); continue; }
    payments.push({ payment_id: 0, order_id: o.order_id, status: 'succeeded', amount: o.amount, paid_at: paid });
    if (o.status === 'returned') payments.push({ payment_id: 0, order_id: o.order_id, status: 'refunded', amount: o.amount, paid_at: paid + r.int(2, 20) * DAY });
  }
  numberPayments(payments);
  return { customers, customer_dim, orders, payments, movers, wholesale };
}

/** Payment IDs follow payment time, as a payment system would assign them. */
export function numberPayments(ps: Payment[]) {
  ps.sort((a, b) => a.paid_at - b.paid_at || a.order_id - b.order_id);
  ps.forEach((p, i) => (p.payment_id = i + 1));
}

/** The nightly snapshot, built at 02:00 UTC the next day from the orders ingested by then. */
export function dailyCounts(orders: Order[]): { count_date: number; order_count: number; built_at: number }[] {
  const out = Array.from({ length: 365 }, (_, d) => ({ count_date: YEAR_START + d * DAY, order_count: 0, built_at: YEAR_START + (d + 1) * DAY + 2 * 3_600_000 }));
  for (const o of orders) {
    const d = Math.floor((o.created_at - YEAR_START) / DAY);
    if (o.ingested_at < out[d].built_at) out[d].order_count++;
  }
  return out;
}

const pad = (n: number) => String(n).padStart(2, '0');
const date = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const ts = (ms: number) => { const d = new Date(ms); return `${date(ms)} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`; };
const money = (cents: number) => `${Math.trunc(cents / 100)}.${pad(cents % 100)}`;

export type TableData = { name: string; columns: [string, string][]; csv: string; rows: number };

/** The five tables as CSV text (no header; no field holds a comma, quote or newline) with their DuckDB types. */
export function toTables(w: Warehouse): TableData[] {
  const t = <T,>(name: string, columns: [string, string][], rows: T[], cells: (x: T) => (string | number | boolean | null)[]): TableData =>
    ({ name, columns, rows: rows.length, csv: rows.map((x) => cells(x).map((v) => (v === null ? '' : String(v))).join(',')).join('\n') + '\n' });
  return [
    t('customers', [['customer_id', 'INTEGER'], ['name', 'VARCHAR'], ['email', 'VARCHAR'], ['city', 'VARCHAR'], ['signup_date', 'DATE']], w.customers,
      (c) => [c.customer_id, c.name, c.email, c.city, date(c.signup_date)]),
    t('customer_dim', [['customer_id', 'INTEGER'], ['region', 'VARCHAR'], ['valid_from', 'DATE'], ['valid_to', 'DATE'], ['is_current', 'BOOLEAN']], w.customer_dim,
      (d) => [d.customer_id, d.region, date(d.valid_from), d.valid_to === null ? null : date(d.valid_to), d.is_current]),
    t('orders', [['order_id', 'INTEGER'], ['customer_id', 'INTEGER'], ['created_at', 'TIMESTAMP'], ['ingested_at', 'TIMESTAMP'], ['status', 'VARCHAR'], ['amount', 'DECIMAL(10,2)']], w.orders,
      (o) => [o.order_id, o.customer_id, ts(o.created_at), ts(o.ingested_at), o.status, money(o.amount)]),
    t('payments', [['payment_id', 'INTEGER'], ['order_id', 'INTEGER'], ['status', 'VARCHAR'], ['amount', 'DECIMAL(10,2)'], ['paid_at', 'TIMESTAMP']], w.payments,
      (p) => [p.payment_id, p.order_id, p.status, money(p.amount), ts(p.paid_at)]),
    t('daily_order_counts', [['count_date', 'DATE'], ['order_count', 'INTEGER'], ['built_at', 'TIMESTAMP']], dailyCounts(w.orders),
      (c) => [date(c.count_date), c.order_count, ts(c.built_at)]),
  ];
}
