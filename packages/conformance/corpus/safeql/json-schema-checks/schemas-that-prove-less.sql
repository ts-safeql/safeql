--# max_version 189999

--# setup
CREATE EXTENSION pg_jsonschema;

CREATE TABLE item (
  id integer PRIMARY KEY,
  untyped jsonb NOT NULL CHECK (jsonb_matches_schema('{ "properties": { "name": { "type": "string" } }, "required": ["name"] }', untyped)),
  parts jsonb NOT NULL CHECK (jsonb_matches_schema('{
    "type": "object",
    "properties": {
      "options": { "type": "object" },
      "pair": { "type": "array", "prefixItems": [{ "type": "string" }], "items": { "type": "number" } },
      "size": { "enum": ["small", { "width": 1 }] },
      "free": true
    },
    "required": ["options", "pair", "size", "free", "code"]
  }', parts)),
  tree jsonb NOT NULL CHECK (jsonb_matches_schema('{
    "$ref": "#/$defs/Node",
    "$defs": {
      "Node": { "type": "object", "properties": { "name": { "type": "string" }, "next": { "$ref": "#/$defs/Node" } }, "required": ["name"] }
    }
  }', tree)),
  old_ref jsonb NOT NULL CHECK (jsonb_matches_schema('{
    "$schema": "http://json-schema.org/draft-07/schema#",
    "$ref": "#/definitions/Code",
    "type": "string",
    "definitions": { "Code": { "type": "integer" } }
  }', old_ref)),
  old_const jsonb NOT NULL CHECK (jsonb_matches_schema('{ "$schema": "http://json-schema.org/draft-04/schema#", "const": "a" }', old_const)),
  bundled jsonb NOT NULL CHECK (jsonb_matches_schema('{
    "type": "object",
    "properties": {
      "code": { "$id": "https://example.com/code", "$ref": "#/$defs/Code", "$defs": { "Code": { "type": "string" } } }
    },
    "required": ["code"],
    "$defs": { "Code": { "type": "integer" } }
  }', bundled))
);

INSERT INTO item VALUES (
  1,
  '["not", "an", "object"]',
  '{"options": {"a": 1}, "pair": ["a", 1], "size": {"width": 1}, "free": null, "code": 1}',
  '{"name": "a", "next": {"name": "b"}}',
  '1',
  '"b"',
  '{"code": "a"}'
);

CREATE TABLE document (
  body jsonb NOT NULL,
  layout jsonb NOT NULL
);

DO $$
DECLARE
  blocks json;
  columns jsonb;
BEGIN
  SELECT json_object_agg('Block' || n, json_build_object(
    'type', 'object',
    'properties', json_build_object('children', json_build_object(
      'type', 'array',
      'items', json_build_object('anyOf', (SELECT json_agg(json_build_object('$ref', '#/$defs/Block' || m)) FROM generate_series(1, 14) AS m))
    ))
  )) INTO blocks FROM generate_series(1, 14) AS n;

  SELECT jsonb_object_agg('Column' || n, json_build_object(
    'type', 'object',
    'properties', json_build_object(
      'left', json_build_object('$ref', '#/$defs/Column' || n - 1),
      'right', json_build_object('$ref', '#/$defs/Column' || n - 1)
    )
  )) INTO columns FROM generate_series(1, 29) AS n;

  EXECUTE format('ALTER TABLE document ADD CHECK (jsonb_matches_schema(%L, body))', json_build_object('$ref', '#/$defs/Block1', '$defs', blocks));
  EXECUTE format('ALTER TABLE document ADD CHECK (jsonb_matches_schema(%L, layout))', jsonb_build_object('$ref', '#/$defs/Column29', '$defs', columns || '{"Column0": {"type": "string"}}'));
END $$;

INSERT INTO document VALUES ('{"children": [{"children": []}]}', '{"left": {"right": {}}, "right": {}}');

--# when a schema leaves open what a value is
--# then properties without a type leave the column any
SELECT untyped FROM item
--> { untyped: any }

--# then only the parts that the schema leaves open are any
SELECT parts FROM item
--> { parts: { options: any; pair: any[]; size: any; free: any; code: any } }

--# then a definition that refers to itself is any where it repeats
SELECT tree FROM item
--> { tree: { name: string; next?: any } }

--# then definitions that all refer to each other are any where they repeat
SELECT body FROM document
--> { body: { children?: any[] } }

--# then a definition with too many parts leaves the definitions it refers to any
SELECT layout FROM document
--> { layout: { left?: any; right?: any } }

--# when the rules of a schema depend on its draft or its $id
--# then a type next to a $ref is not used, as draft 7 ignores it
SELECT old_ref FROM item
--> { old_ref: number }

--# then a draft 4 schema and a part with its own $id are any
SELECT old_const, bundled FROM item
--> { old_const: any; bundled: { code: any } }
