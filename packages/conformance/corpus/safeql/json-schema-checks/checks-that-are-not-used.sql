--# max_version 189999

--# setup
CREATE SCHEMA validation;
CREATE EXTENSION pg_jsonschema SCHEMA validation;

CREATE FUNCTION jsonb_matches_schema(schema json, instance jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE AS 'SELECT true';

CREATE TABLE member (
  id integer PRIMARY KEY,
  profile jsonb NOT NULL CHECK (validation.jsonb_matches_schema('{ "type": "string" }', profile)),
  extra jsonb NOT NULL CHECK (jsonb_matches_schema('{ "type": "string" }', extra)),
  notes text NOT NULL CHECK (validation.jsonb_matches_schema('{ "type": "array" }', notes::jsonb))
);

CREATE FUNCTION draft_members() RETURNS SETOF member
LANGUAGE plpgsql AS $$ BEGIN RETURN QUERY VALUES (1, '{"draft": true}'::jsonb, '1'::jsonb, 'text'); END $$;

INSERT INTO member VALUES (1, '"a"', '1', '[]');

--# when a CHECK calls a function named like the one of pg_jsonschema
--# then the extension's function in another schema types the column
SELECT profile FROM member
--> { profile: string }

--# then a user function with the same name leaves the column any
SELECT extra FROM member
--> { extra: any }

--# when a CHECK does not make the column's JSON fit the schema
--# then a text column that holds JSON is a string inside built JSON
SELECT jsonb_build_object('notes', notes) AS j FROM member
--> { j: { notes: string } }

--# then a row that a function returns was not checked, so profile is any
SELECT d.profile, to_jsonb(d) AS j FROM draft_members() d
--> { profile: any; j: { id: number | null; profile: any; extra: any; notes: string | null } }
