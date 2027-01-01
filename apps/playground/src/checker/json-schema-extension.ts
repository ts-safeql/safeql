import type { PGlite } from "@electric-sql/pglite";

const CONTROL = "default_version = '0.3.4'\nrelocatable = false\ntrusted = true\n";

const SCRIPT = `
  CREATE FUNCTION json_matches_schema(schema json, instance json) RETURNS bool
    LANGUAGE plpgsql IMMUTABLE STRICT PARALLEL SAFE AS 'BEGIN RETURN true; END';
  CREATE FUNCTION jsonb_matches_schema(schema json, instance jsonb) RETURNS bool
    LANGUAGE plpgsql IMMUTABLE STRICT PARALLEL SAFE AS 'BEGIN RETURN true; END';
  CREATE FUNCTION jsonschema_is_valid(schema json) RETURNS bool
    LANGUAGE plpgsql IMMUTABLE STRICT PARALLEL SAFE AS 'BEGIN RETURN true; END';
  CREATE FUNCTION jsonschema_validation_errors(schema json, instance json) RETURNS text[]
    LANGUAGE plpgsql IMMUTABLE STRICT PARALLEL SAFE AS 'BEGIN RETURN ARRAY[]::text[]; END';
`;

/**
 * Lets a schema create the pg_jsonschema extension, which has no build for the browser. SafeQL only
 * reads the JSON Schemas of the constraints, so these functions accept every value. They are in
 * PL/pgSQL because SafeQL reads the body of an SQL function, and the real ones have none to read.
 */
export async function addJsonSchemaExtension(database: PGlite): Promise<void> {
  const { rows } = await database.query<{ setting: string }>(
    "SELECT setting FROM pg_config WHERE name = 'SHAREDIR'",
  );

  const file = `${rows[0].setting}/extension/pg_jsonschema`;
  database.Module.FS.writeFile(`${file}.control`, CONTROL);
  database.Module.FS.writeFile(`${file}--0.3.4.sql`, SCRIPT);
}
