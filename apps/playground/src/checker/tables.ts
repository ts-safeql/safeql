import type { PGlite } from "@electric-sql/pglite";

export interface DatabaseColumn {
  readonly name: string;
  /** The name as a query has to write it, with quotes when it needs them. */
  readonly sql: string;
  readonly type: string;
}

export interface ForeignKey {
  readonly columns: readonly string[];
  readonly table: string;
  readonly targetColumns: readonly string[];
}

export interface DatabaseTable {
  readonly name: string;
  /** The name as a query has to write it, with quotes when it needs them. */
  readonly sql: string;
  readonly columns: readonly DatabaseColumn[];
  readonly foreignKeys: readonly ForeignKey[];
}

export async function listTables(database: PGlite): Promise<readonly DatabaseTable[]> {
  const { rows } = await database.query<DatabaseTable>(`
    SELECT
      CASE WHEN pg_table_is_visible(c.oid) THEN c.relname ELSE n.nspname || '.' || c.relname END AS name,
      c.oid::regclass::text AS sql,
      ARRAY(
        SELECT json_build_object(
          'name', a.attname,
          'sql', quote_ident(a.attname),
          'type', format_type(a.atttypid, a.atttypmod)
        )
        FROM pg_attribute a
        WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
        ORDER BY a.attnum
      ) AS columns,
      ARRAY(
        SELECT json_build_object(
          'columns', ARRAY(
            SELECT quote_ident(a.attname)
            FROM unnest(k.conkey) WITH ORDINALITY AS key (number, place)
            JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = key.number
            ORDER BY key.place
          ),
          'table', k.confrelid::regclass::text,
          'targetColumns', ARRAY(
            SELECT quote_ident(a.attname)
            FROM unnest(k.confkey) WITH ORDINALITY AS key (number, place)
            JOIN pg_attribute a ON a.attrelid = k.confrelid AND a.attnum = key.number
            ORDER BY key.place
          )
        )
        FROM pg_constraint k
        WHERE k.conrelid = c.oid AND k.contype = 'f'
        ORDER BY k.oid
      ) AS "foreignKeys"
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r', 'v', 'm', 'p', 'f')
      AND n.nspname <> 'information_schema'
      AND n.nspname NOT LIKE 'pg\\_%'
    ORDER BY c.oid
  `);

  return rows;
}
