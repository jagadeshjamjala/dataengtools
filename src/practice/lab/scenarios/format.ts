/** A decimal string from DuckDB as dollars: '1234567.8' → '$1,234,567.80'. */
export function dollars(v: string): string {
  const [i, f = ''] = v.replace(/^-/, '').split('.');
  return `${v.startsWith('-') ? '−' : ''}$${i.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${(f + '00').slice(0, 2)}`;
}
