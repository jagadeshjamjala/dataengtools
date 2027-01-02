// Validation queries (how many existing rows a change would hurt) and migration statements per dialect. Pure.
// ALTER TABLE forms and limits checked 2026-12-13 in each vendor's docs (DOCS). Statements are never run here.
import { isColumnName, isTableName, TABLE_RULE } from '../../../lib/sqlName';
import type { Change, Check, Diff } from './diff';
import { DIALECTS, walk, type Dialect, type Field, type Schema } from './model';

export const DOCS: Record<Dialect, string> = {
  postgres: 'https://www.postgresql.org/docs/current/sql-altertable.html',
  snowflake: 'https://docs.snowflake.com/en/sql-reference/sql/alter-table-column',
  bigquery: 'https://cloud.google.com/bigquery/docs/reference/standard-sql/data-definition-language',
  databricks: 'https://docs.databricks.com/aws/en/sql/language-manual/sql-ref-syntax-ddl-alter-table-manage-column',
};

export type Query = { path: string; what: string; sql: string };
export type Skipped = { path: string; why: string };

const TEXT: Record<Dialect, string> = { postgres: 'TEXT', snowflake: 'VARCHAR', bigquery: 'STRING', databricks: 'STRING' };
const CAST_TO: Record<Dialect, Record<string, string>> = {
  postgres: { integer: 'bigint', decimal: 'numeric', date: 'date', timestamp: 'timestamp', boolean: 'boolean' },
  snowflake: { integer: 'NUMBER(38,0)', decimal: 'NUMBER(38,10)', date: 'DATE', timestamp: 'TIMESTAMP_NTZ', boolean: 'BOOLEAN' },
  bigquery: { integer: 'INT64', decimal: 'BIGNUMERIC', date: 'DATE', timestamp: 'TIMESTAMP', boolean: 'BOOL' },
  databricks: { integer: 'BIGINT', decimal: 'DECIMAL(38,10)', date: 'DATE', timestamp: 'TIMESTAMP', boolean: 'BOOLEAN' },
};

function condition(c: Check, col: string, d: Dialect): string {
  switch (c.kind) {
    case 'int-range': {
      const lim = 2n ** BigInt(c.bits - 1);
      return `${col} > ${lim - 1n} OR ${col} < -${lim}`;
    }
    case 'decimal-digits': return `ABS(${col}) >= 1${'0'.repeat(Math.max(0, c.precision - c.scale))}`;
    case 'scale': return `${col} <> ROUND(${col}, ${c.scale})`;
    case 'length': return `LENGTH(CAST(${col} AS ${TEXT[d]})) > ${c.length}`;
    case 'not-null': return `${col} IS NULL`;
    case 'whole-number': return `${col} <> ROUND(${col}, 0)`;
    case 'no-time': return `${col} <> CAST(CAST(${col} AS DATE) AS TIMESTAMP)`;
    case 'castable': {
      const t = CAST_TO[d][c.to];
      if (d === 'postgres') return `${col} IS NOT NULL AND NOT pg_input_is_valid(${col}, '${t}')`; // PostgreSQL 16+
      return `${col} IS NOT NULL AND ${d === 'bigquery' ? 'SAFE_CAST' : 'TRY_CAST'}(${col} AS ${t}) IS NULL`;
    }
    case 'duplicates': return '';
  }
}

/** One COUNT(*) per risky change, run against the table that holds the current data. */
export function validationQueries(diff: Diff, table: string, d: Dialect): { queries: Query[]; skipped: Skipped[]; error?: string } {
  if (!isTableName(table)) return { queries: [], skipped: [], error: `The table name must be ${TABLE_RULE}.` };
  const queries: Query[] = [];
  const skipped: Skipped[] = [];
  for (const c of diff.changes) {
    if (!c.check) continue;
    if (c.check.kind === 'duplicates') {
      const cols = c.check.columns;
      if (!cols.every(isColumnName)) { skipped.push({ path: c.path, why: 'a key column name needs quoting this tool does not write' }); continue; }
      queries.push({ path: c.path, what: `${c.what}: duplicate keys`, sql: `SELECT COUNT(*) AS duplicate_keys\nFROM (SELECT ${cols.join(', ')} FROM ${table} GROUP BY ${cols.join(', ')} HAVING COUNT(*) > 1) d;` });
      continue;
    }
    if (!c.column) { skipped.push({ path: c.path, why: 'nested field: write this check by hand for your dialect' }); continue; }
    if (!isColumnName(c.column)) { skipped.push({ path: c.path, why: 'the column name needs quoting this tool does not write' }); continue; }
    const pg16 = d === 'postgres' && c.check.kind === 'castable' ? ' -- pg_input_is_valid needs PostgreSQL 16+' : '';
    queries.push({ path: c.path, what: c.what, sql: `SELECT COUNT(*) AS affected_rows\nFROM ${table}\nWHERE ${condition(c.check, c.column, d)};${pg16}` });
  }
  return { queries, skipped };
}

/** A type name for this dialect: the incoming DDL's own text when it is DDL, else one mapped from the family. */
export function typeName(f: Field, d: Dialect, fromDdl: boolean): string | null {
  if (fromDdl) return f.originalType;
  const tz = f.tz !== false;
  const m: Record<string, Record<Dialect, string> | undefined> = {
    integer: { postgres: f.bits && f.bits <= 32 ? 'INTEGER' : 'BIGINT', snowflake: 'NUMBER(38,0)', bigquery: 'INT64', databricks: f.bits && f.bits <= 32 ? 'INT' : 'BIGINT' },
    decimal: f.precision !== undefined
      ? { postgres: `NUMERIC(${f.precision},${f.scale ?? 0})`, snowflake: `NUMBER(${f.precision},${f.scale ?? 0})`, bigquery: `NUMERIC(${f.precision},${f.scale ?? 0})`, databricks: `DECIMAL(${f.precision},${f.scale ?? 0})` }
      : { postgres: 'NUMERIC', snowflake: 'NUMBER(38,10)', bigquery: 'BIGNUMERIC', databricks: 'DECIMAL(38,10)' },
    float: { postgres: f.bits === 32 ? 'REAL' : 'DOUBLE PRECISION', snowflake: 'FLOAT', bigquery: 'FLOAT64', databricks: f.bits === 32 ? 'FLOAT' : 'DOUBLE' },
    string: { postgres: f.length ? `VARCHAR(${f.length})` : 'TEXT', snowflake: f.length ? `VARCHAR(${f.length})` : 'VARCHAR', bigquery: f.length ? `STRING(${f.length})` : 'STRING', databricks: 'STRING' },
    boolean: { postgres: 'BOOLEAN', snowflake: 'BOOLEAN', bigquery: 'BOOL', databricks: 'BOOLEAN' },
    date: { postgres: 'DATE', snowflake: 'DATE', bigquery: 'DATE', databricks: 'DATE' },
    time: { postgres: 'TIME', snowflake: 'TIME', bigquery: 'TIME', databricks: 'STRING' },
    timestamp: { postgres: tz ? 'TIMESTAMPTZ' : 'TIMESTAMP', snowflake: tz ? 'TIMESTAMP_TZ' : 'TIMESTAMP_NTZ', bigquery: tz ? 'TIMESTAMP' : 'DATETIME', databricks: tz ? 'TIMESTAMP' : 'TIMESTAMP_NTZ' },
    binary: { postgres: 'BYTEA', snowflake: 'BINARY', bigquery: 'BYTES', databricks: 'BINARY' },
    json: { postgres: 'JSONB', snowflake: 'VARIANT', bigquery: 'JSON', databricks: 'STRING' },
  };
  return m[f.family]?.[d] ?? null;
}

export type Statement = { sql: string; destructive: boolean; held?: boolean };
export type RenameChoice = 'rename' | 'replace';
export type MigrationOptions = {
  renames?: Record<string, RenameChoice>; // by the removed column's path; absent = not decided (no statement for either column)
  backfill?: Record<string, string>; // column path → what existing NULLs become (an SQL expression the user typed)
  allowDestructive?: boolean; // DROP COLUMN and lossy type changes are only written as runnable statements once acknowledged
};
export type Migration = { statements: Statement[]; error?: string; unresolved: string[]; needsBackfill: string[]; destructive: number };

// SQL reserved words that can't be a bare column name in at least one of the four dialects. A bare name on this list
// came from data or a JSON Schema (valid DDL could not have it bare), so how it must be quoted depends on how the table was made.
const RESERVED = new Set(('ALL AND ANY ARRAY AS ASC BETWEEN BOTH BY CASE CAST CHECK COLLATE COLUMN CONSTRAINT CREATE CROSS CURRENT_DATE ' +
  'CURRENT_TIME CURRENT_TIMESTAMP CURRENT_USER DEFAULT DESC DISTINCT DO ELSE END EXCEPT EXISTS FALSE FETCH FOR FOREIGN FROM FULL GRANT ' +
  'GROUP HAVING IN INNER INTERSECT INTO IS JOIN LATERAL LEADING LEFT LIKE LIMIT NATURAL NOT NULL OFFSET ON OR ORDER OUTER PRIMARY ' +
  'QUALIFY REFERENCES RIGHT ROW ROWS SELECT SOME TABLE THEN TO TRAILING TRUE UNION UNIQUE USER USING WHEN WHERE WINDOW WITH').split(' '));
const BARE = /^[A-Za-z_][A-Za-z0-9_$]*$/;

/** A column name as the dialect must see it: bare when it was bare (so case folds the way the table was made), quoted when it was quoted. Null when this tool can't know. */
export function columnSql(name: string, quoted: boolean | undefined, d: Dialect): string | null {
  if (!quoted) return BARE.test(name) && !RESERVED.has(name.toUpperCase()) ? name : null;
  if (!name || /[\u0000-\u001f]/.test(name)) return null;
  if (d === 'bigquery') return '`' + name.replace(/[\\`]/g, (c) => '\\' + c) + '`';
  if (d === 'databricks') return '`' + name.replace(/`/g, '``') + '`';
  return '"' + name.replace(/"/g, '""') + '"';
}

/** Why a backfill expression can't go into the script, or null. It is the user's own SQL, kept to one expression. */
export function backfillProblem(e: string): string | null {
  if (!e.trim()) return 'empty';
  if (/;|--|\/\*/.test(e)) return 'one expression only: no ;, -- or /*';
  if ((e.match(/'/g) ?? []).length % 2) return 'unbalanced quote';
  return null;
}

/** The statements as one script; held statements stay commented out. */
export const migrationText = (m: Migration) =>
  m.statements.map((x) => (x.held ? `-- ${x.sql} -- DESTRUCTIVE: not included until you acknowledge it` : x.destructive ? `${x.sql} -- DESTRUCTIVE` : x.sql)).join('\n');

/**
 * A plan that moves a table from the baseline to the incoming schema: preflight queries, then one chosen set of statements,
 * then what can and can't be undone. Never two alternatives for the same column; a possible rename writes nothing until chosen.
 */
export function migration(diff: Diff, base: Schema, inc: Schema, table: string, d: Dialect, o: MigrationOptions = {}): Migration {
  const result: Migration = { statements: [], unresolved: [], needsBackfill: [], destructive: 0 };
  if (!isTableName(table)) return { ...result, error: `The table name must be ${TABLE_RULE}.` };
  const out: Statement[] = [];
  const note = (s: string) => out.push({ sql: `-- ${s}`, destructive: false });
  const run = (s: string, destructive = false) => {
    if (destructive) result.destructive++;
    out.push({ sql: s, destructive, ...(destructive && !o.allowDestructive && { held: true }) });
  };
  const fromDdl = inc.format === 'ddl' && inc.dialect === d;
  const incField = (p: string) => walk(inc.fields).find((f) => f.path.toLowerCase() === p.toLowerCase());
  const baseField = (p: string) => walk(base.fields).find((f) => f.path.toLowerCase() === p.toLowerCase());
  const alter = `ALTER TABLE ${table}`;
  const mapNote = 'Databricks (Delta): needs column mapping enabled (delta.columnMapping.mode = \'name\').';
  const done = new Set<Change>();
  const typed = new Set<string>();
  const undo = new Set<string>(), lasting = new Set<string>(); // what this plan holds that can / can't be reversed

  for (const c of diff.changes) {
    if (done.has(c)) continue;
    const name = c.path.split('.').pop()!;
    if (c.path !== '(table)' && (c.path.includes('.') || c.path.includes('[]'))) { note(`${c.path}: nested field (${c.what}): change it by hand.`); continue; }
    const f = c.what.startsWith('Added') ? incField(c.path) : baseField(c.path);
    const col = c.path === '(table)' ? '' : columnSql(name, f?.quoted, d);
    if (c.path !== '(table)' && !col) { note(`${c.path}: the name needs quoting that depends on how the table was created; write this change by hand (${c.what}).`); continue; }

    if (c.rename && c.what.startsWith('Removed')) {
      const pair = diff.changes.find((x) => x.rename && x.what.startsWith('Added') && x.path === c.rename!.to);
      if (pair) done.add(pair);
      const to = c.rename.to;
      const toField = incField(to)!;
      const toCol = columnSql(to, toField.quoted, d);
      if (!toCol) { note(`${c.path} → ${to}: the new name needs quoting that depends on how the table was created; write this change by hand.`); continue; }
      const choice = o.renames?.[c.path];
      if (!choice) {
        result.unresolved.push(c.path);
        note(`${c.path} → ${to}: possibly a rename (not confirmed). Choose "renamed" or "different columns" for it; until then neither column is changed.`);
        continue;
      }
      if (d === 'databricks') note(mapNote);
      if (choice === 'rename') {
        run(`${alter} RENAME COLUMN ${col} TO ${toCol};`);
        undo.add('a RENAME (rename it back)');
      } else {
        run(`${alter} DROP COLUMN ${col};`, true);
        lasting.add('DROP COLUMN');
        addColumn(toField, to, toCol);
      }
      continue;
    }
    if (c.what === 'Removed') {
      if (d === 'databricks') note(mapNote);
      run(`${alter} DROP COLUMN ${col};`, true);
      lasting.add('DROP COLUMN');
    } else if (c.what.startsWith('Added')) {
      addColumn(incField(c.path)!, name, col!);
    } else if (c.what === 'Nullable → NOT NULL') {
      if (d === 'bigquery') note(`${name}: BigQuery's DDL has no statement to make an existing column NOT NULL (REQUIRED); recreate the table to change it.`);
      else enforce(c.path, col!, true);
    } else if (c.what === 'NOT NULL → nullable') {
      run(`${alter} ALTER COLUMN ${col} DROP NOT NULL;`);
      undo.add('DROP NOT NULL (set it again)');
    } else if (c.what === 'Default changed') {
      const b = incField(c.path)!;
      if (d === 'snowflake') note(`${name}: check Snowflake's ALTER COLUMN docs for changing a default; this tool does not write it.`);
      else run(b.defaultValue === undefined ? `${alter} ALTER COLUMN ${col} DROP DEFAULT;` : `${alter} ALTER COLUMN ${col} SET DEFAULT ${b.defaultValue};`);
    } else if (c.after && c.before && (c.what === 'Type changed' || /widened|narrowed|reduced|increased/.test(c.what))) {
      if (typed.has(c.path)) continue; // one statement per column, even when two limits shrink
      typed.add(c.path);
      typeChange(baseField(c.path)!, incField(c.path)!, name, col!, c);
    } else if (c.what.startsWith('Time zone') && d === 'postgres') {
      const t = typeName(incField(c.path)!, d, fromDdl);
      note(`${name}: AT TIME ZONE says which zone the old values were written in; 'UTC' is a placeholder: use the real one.`);
      run(`${alter} ALTER COLUMN ${col} TYPE ${t} USING ${col} AT TIME ZONE 'UTC';`);
      lasting.add('a type change');
    } else if (c.path === '(table)' || c.what.startsWith('Time zone') || c.what === 'Allowed values changed' || c.what === 'Name case changed' || c.what === 'Type not recognized') {
      note(`${c.path === '(table)' ? '' : `${name}: `}${c.what}: no single statement; ${c.what === 'Columns reordered' ? 'readers that go by position need the new order, or a view with the old order.' : 'plan it by hand (often a new table and a copy).'}`);
    }
  }

  const dname = DIALECTS.find((x) => x.id === d)!.name;
  const pre = validationQueries(diff, table, d).queries;
  const s = result.statements;
  const head = (t: string) => s.push({ sql: `-- ${t}`, destructive: false });
  head(`Migration for ${dname}, written by DataEngTools. It has not been run on ${dname}: try it on a copy of the table first.`);
  if (pre.length) {
    head('1. Preflight (read-only). Each query counts the rows a change would hurt: go on only when it returns 0.');
    for (const q of pre) { head(`${q.path}: ${q.what}`); s.push(...q.sql.split('\n').map((l) => ({ sql: l, destructive: false }))); }
  }
  head(`${pre.length ? '2. ' : ''}Changes`);
  s.push(...out);
  if (result.destructive && !o.allowDestructive) head(`${result.destructive} DESTRUCTIVE statement${result.destructive > 1 ? 's are' : ' is'} commented out: ${result.destructive > 1 ? 'they remove' : 'it removes'} or rewrite${result.destructive > 1 ? '' : 's'} data. Acknowledge that in the tool to include ${result.destructive > 1 ? 'them' : 'it'}.`);
  if (undo.size || lasting.size) head(`${pre.length ? '3. ' : ''}Undoing it: ${[undo.size && `${[...undo].join(', ')} can be reversed`, lasting.size && `${[...lasting].join(', ')} can't be undone from this script: back the table up first (or know your time-travel window)`].filter(Boolean).join('; ')}.`);
  return result;

  /** Existing rows must all have a value before NOT NULL: backfill with the user's expression, then enforce. Without one, a manual plan. */
  function enforce(path: string, col: string, existing: boolean) {
    const e = o.backfill?.[path] ?? '';
    const problem = backfillProblem(e);
    if (problem) {
      result.needsBackfill.push(path);
      note(`${col}: NOT NULL needs a value in every existing row. Give a backfill expression (what NULLs become) to get runnable SQL${problem === 'empty' ? '' : ` (${problem})`}. By hand:`);
      note(`  UPDATE ${table} SET ${col} = <backfill> WHERE ${col} IS NULL;`);
      note(`  ${alter} ALTER COLUMN ${col} SET NOT NULL;${existing ? ' -- needs 0 NULLs first (see preflight)' : ''}`);
      return;
    }
    run(`UPDATE ${table} SET ${col} = ${e.trim()} WHERE ${col} IS NULL;`);
    lasting.add('UPDATE');
    run(`${alter} ALTER COLUMN ${col} SET NOT NULL;`);
  }

  function addColumn(f: Field, name: string, col: string) {
    const t = typeName(f, d, fromDdl);
    if (!t) { note(`${name}: no ${d} type for ${f.family}; add it by hand.`); return; }
    const def = f.defaultValue !== undefined ? ` DEFAULT ${f.defaultValue}` : '';
    const nn = f.nullable === false;
    undo.add('ADD COLUMN (drop the new column)');
    if (d === 'bigquery') {
      run(`${alter} ADD COLUMN ${col} ${t}${def};`);
      if (nn) note(`${name}: BigQuery can't add a REQUIRED (NOT NULL) column to an existing table: it was added as nullable.`);
    } else if (d === 'databricks') {
      run(`${alter} ADD COLUMN ${col} ${t};`);
      if (def) note(`${name}: Delta adds columns as NULL for existing rows and takes no DEFAULT here. Set the default with ALTER COLUMN ... SET DEFAULT.`);
      if (nn) enforce(f.path, col, false);
    } else if (nn && !def) {
      run(`${alter} ADD COLUMN ${col} ${t};`); // nullable first: NOT NULL with no default fails on a table that has rows
      enforce(f.path, col, false);
    } else {
      run(`${alter} ADD COLUMN ${col} ${t}${def}${nn ? ' NOT NULL' : ''};`);
    }
  }

  function typeChange(a: Field, b: Field, name: string, col: string, c: Change) {
    const t = typeName(b, d, fromDdl);
    if (!t) { note(`${name}: no ${d} type for ${b.family}; change it by hand.`); return; }
    const lossy = c.risk === 'high';
    const rebuild = `${name}: ${d === 'snowflake' ? 'Snowflake' : d === 'bigquery' ? 'BigQuery' : 'Databricks'} can't make this change in place (${c.before} → ${c.after}). Add a new column, fill it from the old one, then drop and rename.`;
    lasting.add('a type change');
    if (d === 'postgres') {
      run(`${alter} ALTER COLUMN ${col} TYPE ${t}${a.family !== b.family ? ` USING ${col}::${t}` : ''};${lossy ? ' -- fails or rounds when existing values do not fit: run the preflight first' : ''}`, lossy);
    } else if (d === 'snowflake') {
      // Allowed in place: longer VARCHAR; NUMBER precision up (down only if values fit); never scale or type changes.
      const ok = (a.family === 'string' && b.family === 'string' && (b.length === undefined || (a.length !== undefined && b.length > a.length)))
        || (a.family === 'decimal' && b.family === 'decimal' && (a.scale ?? 0) === (b.scale ?? 0));
      if (ok) run(`${alter} ALTER COLUMN ${col} SET DATA TYPE ${t};${lossy ? ' -- fails unless every existing value fits' : ''}`, lossy);
      else note(rebuild);
    } else if (d === 'bigquery') {
      const ok = (a.family === 'integer' && ['decimal', 'float'].includes(b.family))
        || (a.family === 'decimal' && (b.family === 'float' || (b.family === 'decimal' && !lossy)))
        || (a.family === 'string' && b.family === 'string' && !lossy);
      if (ok) run(`${alter} ALTER COLUMN ${col} SET DATA TYPE ${t};`);
      else note(rebuild);
    } else {
      note(`${name}: ${c.before} → ${c.after}. Databricks changes a column type in place only with Delta type widening (check its docs for this pair); otherwise rewrite the table.`);
    }
  }
}
