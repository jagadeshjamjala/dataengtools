// Invented orders, built to trip most checks. Deterministic.
const STATUS = ['shipped', 'delivered', 'pending', 'cancelled'];
const COUNTRY: [string, string][] = [['US', 'United States'], ['DE', 'Germany'], ['FR', 'France'], ['IN', 'India']];
const day = (n: number) => new Date(Date.UTC(2026, 0, 1 + n)).toISOString().slice(0, 10);

function rows(): string[][] {
  const out: string[][] = [];
  for (let i = 0; i < 58; i++) {
    const d = i + (i >= 20 ? 2 : 0); // two days missing
    const [code, country] = COUNTRY[i % 4];
    out.push([
      String(1001 + i), `C${100 + (i % 20)}`, `user${i % 20}@example.com`, day(d), day(d + 2), STATUS[Math.floor(i / 3) % 4], code, country,
      (20 + ((i * 7.35) % 180)).toFixed(2), String(1 + (i % 5)), '', i % 7 === 0 ? 'gift wrap' : i % 3 === 0 ? 'NULL' : i % 5 === 0 ? 'N/A' : '',
      `+1 555-01${String(i % 100).padStart(2, '0')}`, 'web',
    ]);
  }
  const set = (r: number, c: number, v: string) => (out[r][c] = v);
  set(5, 2, 'user5@example'); set(12, 2, 'unknown');
  set(33, 3, '2026-02-30');
  set(7, 4, day(4)); set(45, 4, '2099-12-31');
  set(3, 5, 'Shipped'); set(9, 5, 'shipped '); set(50, 5, 'returnd');
  set(25, 7, 'Germny');
  set(15, 8, '-45.00'); set(30, 8, '98000.00');
  set(18, 9, 'two'); set(22, 9, '-1');
  out.push([...out[10]]); // an exact duplicate row
  out.push([...out[30]]); out[59][0] = '1031'; out[59][8] = '75.10'; // a reused order id
  return out;
}

const HEADER = ['order_id', 'customer_id', 'customer_email', 'order_date', 'ship_date', 'status', 'country_code', 'country', 'amount', 'quantity', 'discount_code', 'notes', 'phone', 'channel'];
export const EXAMPLE_NAME = 'orders.csv';
export const EXAMPLE = [HEADER, ...rows()].map((r) => r.join(',')).join('\n') + '\n';

// Last month's load of the same feed (more rows, smaller amounts), and the customers file the orders point at.
export const BASELINE_NAME = 'orders_last_month.csv';
export const BASELINE = [HEADER, ...Array.from({ length: 80 }, (_, i) => {
  const [code, country] = COUNTRY[i % 4];
  return [String(901 + i), `C${100 + (i % 20)}`, `user${i % 20}@example.com`, day(i - 80), day(i - 78), STATUS[i % 4], code, country,
    (10 + ((i * 3.1) % 90)).toFixed(2), String(1 + (i % 5)), '', '', `+1 555-01${String(i % 100).padStart(2, '0')}`, 'web'];
})].map((r) => r.join(',')).join('\n') + '\n';

export const RELATED_NAME = 'customers.csv';
export const RELATED = ['customer_id,customer_name,segment', ...Array.from({ length: 19 }, (_, i) => `C${100 + i},Customer ${i + 1},${['retail', 'business'][i % 2]}`)].join('\n') + '\n'; // C119 is missing
