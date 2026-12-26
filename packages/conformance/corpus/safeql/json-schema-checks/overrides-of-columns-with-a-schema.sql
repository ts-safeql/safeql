--# max_version 189999
--# options {"overrides":{"types":{"jsonb":"Json","member_address":"Address","member_state":"string"},"columns":{"member.profile":"Profile","member.settings":"Settings"}}}

--# setup
CREATE EXTENSION pg_jsonschema;

CREATE DOMAIN member_address AS jsonb CHECK (jsonb_matches_schema('{ "type": "object", "required": ["city"] }', VALUE));

CREATE DOMAIN member_state AS jsonb CHECK (jsonb_matches_schema('{ "enum": ["new", "active"] }', VALUE));

CREATE TABLE member (
  id integer PRIMARY KEY,
  profile jsonb CHECK (jsonb_matches_schema('{ "type": "object", "properties": { "name": { "type": "string" } } }', profile)),
  extra jsonb NOT NULL CHECK (jsonb_matches_schema('{ "enum": ["new", null] }', extra)),
  settings json NOT NULL CHECK (json_matches_schema('{ "type": ["boolean", "string"] }', settings)),
  address member_address,
  state member_state
);

INSERT INTO member VALUES (1, '{"name": "ann"}', '"new"', 'true', '{"city": "Rome"}', '"new"'), (2, NULL, 'null', 'false', NULL, NULL);

--# when a column with a JSON Schema has an override
--# then the column override and the type override win over the schema
SELECT profile, extra, settings FROM member
--> { profile: Profile | null; extra: Json; settings: Settings }

--# then they win inside built JSON and in a coalesce to an empty object
SELECT jsonb_build_object('profile', profile, 'extra', extra, 'settings', settings) AS j, coalesce(profile, '{}') AS profile FROM member
--> { j: { profile: Profile | null; extra: Json; settings: Settings }; profile: Json }

--# then the type override wins in a VALUES list
SELECT listed.extra FROM member CROSS JOIN LATERAL (VALUES (member.extra)) AS listed (extra)
--> { extra: Json }

--# then an override with the type of an enum's values replaces the enum
SELECT state, jsonb_build_object('state', state) AS j FROM member
--> { state: string | null; j: { state: string | null } }

--# then the override of a domain does not cover a value from outside the domain
SELECT address, coalesce(address, '{}'::jsonb) AS filled, coalesce(address, '{}') AS filled_too, coalesce(address, 'null'::jsonb) AS nulled FROM member
--> { address: Address | null; filled: Json; filled_too: Json; nulled: Json }
