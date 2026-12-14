// How the user's query is run in the sandbox. Pure.
// Every column comes back as text so results compare the same way in the browser and in Node. The newline before ")"
// keeps a trailing "-- comment" in the query from swallowing it; the wrapped text is parsed again before it runs.
export const wrap = (query: string) => `SELECT COLUMNS(*)::VARCHAR FROM (\n${query}\n) AS q`;

/** Settings applied once, before any user query: no files, no network, no extensions, and no way to turn them back on. */
export const LOCKDOWN = ['SET enable_external_access = false', 'SET lock_configuration = true'];
