// Names that go into SQL people will run. One rule for every generator.
// Each part is bare (letters, digits, _ $) or wrapped in one pair of double quotes. An unbalanced quote could
// turn the rest of a generated statement into an identifier (e.g. swallow a DELETE's WHERE), so it is refused.
const PART = String.raw`(?:[A-Za-z0-9_$]+|"[A-Za-z0-9_$]+")`;
const TABLE = new RegExp(`^${PART}(?:\\.${PART}){0,2}$`); // table, schema.table or db.schema.table
const COLUMN = new RegExp(`^${PART}$`);

export const isTableName = (s: string) => TABLE.test(s);
export const isColumnName = (s: string) => COLUMN.test(s);
export const TABLE_RULE = 'letters, digits, _ and $, optionally "quoted", with up to two dots (db.schema.table)';
export const COLUMN_RULE = 'letters, digits, _ and $, optionally "quoted"';
