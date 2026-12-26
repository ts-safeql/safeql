--# max_version 189999

--# setup
CREATE EXTENSION pg_jsonschema;

CREATE DOMAIN member_address AS jsonb CHECK (jsonb_matches_schema('{
  "type": "object",
  "properties": { "city": { "type": "string" }, "zip": { "type": "integer" } },
  "required": ["city", "zip"]
}', VALUE));

CREATE TABLE member (
  id integer PRIMARY KEY,
  profile jsonb NOT NULL CHECK (jsonb_matches_schema('{
    "type": "object",
    "properties": { "name": { "type": "string" }, "age": { "type": "integer" } },
    "required": ["name"]
  }', profile)),
  settings json CHECK (json_matches_schema('{
    "type": "object",
    "properties": { "theme": { "enum": ["light", "dark"] }, "beta": { "type": "boolean" } },
    "required": ["theme", "beta"]
  }', settings) AND length(settings::text) < 1000),
  tags jsonb NOT NULL CHECK (jsonb_matches_schema('{ "type": "array", "items": { "type": "string" } }', tags)),
  address member_address,
  extra jsonb
);

CREATE TABLE request (
  id integer NOT NULL,
  state text NOT NULL,
  body jsonb CHECK (body IS NULL OR jsonb_matches_schema('{ "type": "array", "items": { "type": "number" } }', body))
) PARTITION BY LIST (state);

CREATE TABLE open_request PARTITION OF request FOR VALUES IN ('open');

CREATE TYPE contact AS (name text, address member_address);

CREATE FUNCTION list_contacts() RETURNS SETOF contact
LANGUAGE plpgsql AS $$ BEGIN RETURN NEXT ROW('ann', '{"city": "Rome", "zip": 1}')::contact; RETURN NEXT NULL; END $$;

INSERT INTO request VALUES (1, 'open', '[1, 2]'), (2, 'open', NULL);

INSERT INTO member VALUES
  (1, '{"name": "ann", "age": 30, "nickname": "a"}', '{"theme": "dark", "beta": true}', '["new"]', '{"city": "Rome", "zip": 1}', '1'),
  (2, '{"name": "bob"}', NULL, '[]', NULL, NULL);

--# when a JSON column has a CHECK that matches it against a JSON Schema
--# then the column is an object with an optional key for each key not required
SELECT profile FROM member
--> { profile: { name: string; age?: number } }

--# then a nullable json column with one more condition in the CHECK is nullable
SELECT settings FROM member
--> { settings: { theme: 'light' | 'dark'; beta: boolean } | null }

--# then an array schema and a schema on a domain type their columns too
SELECT tags, address FROM member
--> { tags: string[]; address: { city: string; zip: number } | null }

--# then a CHECK that also lets NULL through types a partitioned table's column
SELECT body FROM request
--> { body: number[] | null }

--# then RETURNING types the column of the row it writes
INSERT INTO member (id, profile, tags) VALUES (3, '{"name": "kim"}', '[]') RETURNING profile, settings
--> { profile: { name: string; age?: number }; settings: { theme: 'light' | 'dark'; beta: boolean } | null }

--# when a column with a JSON Schema is put inside other JSON
--# then a built object and an aggregate keep the column's type
SELECT jsonb_build_object('profiles', json_agg(profile)) AS team FROM member
--> { team: { profiles: { name: string; age?: number }[] | null } }

--# then json_agg() of the column is a list
SELECT json_agg(profile) AS profiles FROM member
--> { profiles: { name: string; age?: number }[] | null }
--~ profiles is never null: the query has no rows that would make it null

--# then to_jsonb() of the row types each column that has a schema
SELECT to_jsonb(m) AS member FROM member m
--> { member: { id: number; profile: { name: string; age?: number }; settings: { theme: 'light' | 'dark'; beta: boolean } | null; tags: string[]; address: { city: string; zip: number } | null; extra: any } }

--# then a row that a function returns keeps the schema of a domain
SELECT to_jsonb(c) AS contact FROM list_contacts() c
--> { contact: { name: string | null; address: { city: string; zip: number } | null } }

--# then a coalesce to an empty object makes the keys optional
SELECT coalesce(settings, '{}') AS settings, coalesce(address, '{}') AS address FROM member
--> { settings: { theme?: 'light' | 'dark'; beta?: boolean }; address: { city?: string; zip?: number } }

--# when a value was not checked against the schema
--# then a constant next to a column whose domain has a schema makes it any
SELECT coalesce(address, '{"city": null}') AS address FROM member
--> { address: any }
