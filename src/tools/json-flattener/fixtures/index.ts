// Invented records for tests and "Try an example". No real customers or orders.

export const EXAMPLE = `{"order_id": 1001, "placed_at": "2026-03-02T09:15:00Z", "customer": {"name": "Ada Brook", "address": {"city": "Leeds", "zip": "LS1 4AP"}}, "first name": "Ada", "items": [{"sku": "TEA-01", "qty": 2, "price": 4.5}, {"sku": "MUG-07", "qty": 1, "price": 9.99}], "payments": [{"method": "card", "amount": 13.99}, {"method": "voucher", "amount": 5}]}
{"order_id": 1002, "placed_at": "2026-03-02T10:02:00Z", "customer": {"name": "Ben Ortiz", "address": {"city": "Porto", "zip": "4000-322"}}, "first name": "Ben", "items": [{"sku": "TEA-02", "qty": 3, "price": 5}], "payments": [{"method": "card", "amount": 10}, {"method": "voucher", "amount": 5}], "coupon": "SPRING"}
{"order_id": 1003, "placed_at": "2026-03-03T08:40:00Z", "customer": {"name": "Chen Wu", "address": {"city": "Lyon", "zip": 69001}}, "first name": "Chen", "items": [], "payments": []}
{"order_id": 1004, "placed_at": "2026-03-03T11:30:00Z", "customer": {"name": "Dara Kim", "address": {"city": "Oslo", "zip": "0150"}}, "first name": null, "items": [{"sku": "POT-03", "qty": 1, "price": 22}, {"sku": "TEA-01", "qty": 4, "price": 4.5}, {"sku": "CUP-02", "qty": 2, "price": 3.25}], "payments": [{"method": "card", "amount": 41.5}]}`;

/** The brief's fixtures, by name. Each is the text a user would paste. */
export const FIXTURES: Record<string, string> = {
  'simple object': '{"id": 1, "name": "Kettle", "price": 24.5, "in_stock": true}',
  'array of objects': '[{"id": 1, "city": "Leeds"}, {"id": 2, "city": "Porto"}, {"id": 3, "city": null}]',
  ndjson: '{"id": 1, "tags": ["a", "b"]}\n{"id": 2, "tags": []}\n\n{"id": 3}\n',
  'array of scalars': '[3, 1, 4, 1, 5]',
  'nested array inside array': '[{"id": 1, "boxes": [{"box": "A", "items": [{"sku": "X1"}, {"sku": "X2"}]}, {"box": "B", "items": []}]}, {"id": 2, "boxes": [{"box": "C", "items": [{"sku": "Y1"}]}]}]',
  'empty and missing arrays': '[{"id": 1, "items": [{"sku": "A"}]}, {"id": 2, "items": []}, {"id": 3}, {"id": 4, "items": null}]',
  'mixed types': '[{"id": 1, "zip": "LS1"}, {"id": 2, "zip": 69001}, {"id": 3, "zip": true}, {"id": 4, "zip": null}]',
  'sparse field': JSON.stringify(Array.from({ length: 40 }, (_, i) => (i === 7 ? { id: i + 1, promo: 'WELCOME' } : { id: i + 1 }))),
  'key with space, dot and quote': '[{"first name": "Ada", "a.b": 1, "say \\"hi\\"": "yes", "2nd": "x", "it\'s": "ok"}, {"first name": "Ben", "a.b": 2, "say \\"hi\\"": "no", "2nd": "y", "it\'s": "fine"}]',
  'big integer': '[{"id": 9007199254740993, "n": 1}, {"id": 12, "n": 2}]',
};
