import type {Sql, SqlValue} from './sql';

/** Rows per multi-row VALUES insert statement; well under Postgres' 65,535 parameters. */
const CHUNK = 500;
/** Rows per bulk UNNEST insert statement (fixed 5–6 parameters regardless of row count). */
export const UNNEST_CHUNK = 5_000;

/** Formats a JS string array as a Postgres `text[]` literal. */
export function pgTextArray(values: readonly string[]): string {
  return `{${values.map(v => `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`).join(',')}}`;
}

/** Formats a JS nullable integer array as a Postgres `int[]` literal. */
export function pgIntArray(values: readonly (number | null)[]): string {
  return `{${values.map(v => (v === null ? 'NULL' : String(v))).join(',')}}`;
}

/** Inserts `rows` (each `columns.length` values) in as few statements as it can. */
export async function insertRows(
  sql: Sql,
  table: string,
  columns: readonly string[],
  rows: readonly SqlValue[][],
  suffix = '',
): Promise<void> {
  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK);
    const params: SqlValue[] = [];

    const values = chunk.map(row => {
      const marks = row.map(v => {
        params.push(v);

        return `$${params.length}`;
      });

      return `(${marks.join(', ')})`;
    });

    await sql.query(
      `insert into ${table} (${columns.join(', ')}) values ${values.join(', ')} ${suffix}`,
      params,
    );
  }
}

export const nextVersion = async (sql: Sql): Promise<number> => {
  const rows = await sql.query<{v: string}>(
    "select nextval('versions')::text as v",
  );

  return Number(rows[0]!.v);
};

/** Default tenant id used by local Postgres databases and single-tenant tests. */
export const LOCAL_ACCOUNT_ID = 'local';
