--# max_version 189999
--# options {"overrides":{"types":{"jsonb":"Json"},"columns":{"member.profile":"Profile","member.settings":"Settings"}}}

--# setup
CREATE EXTENSION pg_jsonschema;

CREATE TABLE member (
  id integer PRIMARY KEY,
  profile jsonb CHECK (jsonb_matches_schema('{ "type": "object", "properties": { "name": { "type": "string" } } }', profile)),
  extra jsonb NOT NULL CHECK (jsonb_matches_schema('{ "type": ["array", "null"] }', extra)),
  settings json NOT NULL CHECK (json_matches_schema('{ "type": ["boolean", "string"] }', settings))
);

INSERT INTO member VALUES (1, '{"name": "ann"}', '[]', 'true'), (2, NULL, 'null', 'false');

--# when a column with a JSON Schema has an override
--# then the column override and the type override win over the schema
SELECT profile, extra, settings FROM member
--> { profile: Profile | null; extra: Json; settings: Settings }

--# then they win inside built JSON and in a coalesce to an empty object
SELECT jsonb_build_object('profile', profile, 'extra', extra, 'settings', settings) AS j, coalesce(profile, '{}') AS profile FROM member
--> { j: { profile: Profile | null; extra: Json; settings: Settings }; profile: Json }
