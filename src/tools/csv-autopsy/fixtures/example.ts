// Invented customers export with typical problems (see the registry sample: line 10 has 7 fields).
const lines = [
  'customer_id,name,email,signup_date,city,lifetime_value',
  '1001,Ava Patel,ava@example.com,2026-01-15,Austin,1200.50',
  '1002,"Lee, Jordan",jordan@example.com,2026-01-17,Denver,340.00',
  '1003,Sam\u00A0Ortiz,sam@example.com,2026-01-20,Boston ,NULL',
  '1004,Mia Chen,mia@example.com,01/22/2026,Seattle,',
  '1005,Noah Kim,noah@example.com,2026-01-25,Chicago,"1,050.00"',
  '1006,Zoe Brooks,zoe@example.com,2026-01-28,"Portland\nOR",410.25',
  '1007,"=HYPERLINK(""http://example.com"",""Prize"")",eli@example.com,2026-02-01,Miami,75.10',
  '1008,Ivy Diaz,ivy@example.com,2026-02-03,Dallas,Houston,99.00',
  '1009,Max Reed,max@example.com,2026-02-05,Phoenix,N/A',
];
// One LF among CRLF line endings, as when files from two systems are stitched together.
export const EXAMPLE_NAME = 'customers_export.csv';
export const EXAMPLE = lines.slice(0, 5).join('\r\n') + '\n' + lines.slice(5).join('\r\n') + '\r\n';
