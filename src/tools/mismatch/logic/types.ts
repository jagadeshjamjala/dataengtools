export type Cell = string | null;
/** Columnar: data[c][r] is the value of column c in row r. Everything is text (CSV loads as VARCHAR). */
export type Table = { name: string; columns: string[]; data: Cell[][]; rows: number };
export type Pair = [string, string]; // [column in A, column in B]
