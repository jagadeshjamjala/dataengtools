Invented fixtures for e2e tests. `customers.parquet` was written with DuckDB 1.4.3 (Python) from the same rows as
`customers.csv`, except: customer 1's zip keeps its leading zeros and customer 2's name is not uppercased.
- customers.ndjson: same customers as JSON lines; balance is 'n/a' for customer 3 (a type mismatch).
