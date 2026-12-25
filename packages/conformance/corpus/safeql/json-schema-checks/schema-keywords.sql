--# max_version 189999

--# setup
CREATE EXTENSION pg_jsonschema;

CREATE TABLE item (
  id integer PRIMARY KEY,
  kind jsonb NOT NULL CHECK (jsonb_matches_schema('{ "enum": ["book", 2, true, null] }', kind)),
  note jsonb NOT NULL CHECK (jsonb_matches_schema('{ "type": ["string", "null"] }', note)),
  price jsonb NOT NULL CHECK (jsonb_matches_schema('{
    "oneOf": [
      { "type": "object", "properties": { "type": { "const": "free" } }, "required": ["type"] },
      { "type": "object", "properties": { "type": { "const": "paid" }, "amount": { "type": "number" } }, "required": ["type", "amount"] }
    ]
  }', price)),
  owner jsonb NOT NULL CHECK (jsonb_matches_schema('{
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "$ref": "#/$defs/Person",
    "$defs": {
      "Person": { "type": "object", "properties": { "code": { "type": "string", "pattern": "^\\d+$" }, "home": { "$ref": "#/$defs/Home" } }, "required": ["code", "home"] },
      "Home": { "type": "object", "properties": { "city": { "anyOf": [{ "type": "string" }, { "type": "null" }] } }, "required": ["city"] }
    }
  }', owner)),
  shape jsonb NOT NULL CHECK (jsonb_matches_schema('{
    "type": "object",
    "oneOf": [
      { "properties": { "kind": { "const": "circle" }, "radius": { "type": "number" } }, "required": ["kind", "radius"] },
      { "properties": { "kind": { "const": "square" }, "side": { "type": "number" } }, "required": ["kind", "side"] }
    ]
  }', shape)),
  label jsonb NOT NULL CHECK (jsonb_matches_schema('{
    "allOf": [{ "$ref": "#/$defs/Label" }],
    "$defs": { "Label": { "type": "object", "properties": { "text": { "type": "string" } }, "required": ["text"] } }
  }', label))
);

INSERT INTO item VALUES
  (1, '"book"', '"n"', '{"type": "free"}', '{"code": "12", "home": {"city": "Rome"}}', '{"kind": "circle", "radius": 1}', '{"text": "a"}'),
  (2, '2', 'null', '{"type": "paid", "amount": 1.5}', '{"code": "7", "home": {"city": null}}', '{"kind": "square", "side": 2}', '{"text": "a"}'),
  (3, 'true', '""', '{"type": "free"}', '{"code": "7", "home": {"city": null}}', '{"kind": "circle", "radius": 1}', '{"text": "a"}'),
  (4, 'null', '""', '{"type": "free"}', '{"code": "7", "home": {"city": null}}', '{"kind": "square", "side": 2}', '{"text": "a"}');

--# when a schema lists the values or types a JSON column can hold
--# then the column is a union, with null for JSON's null
SELECT kind, note FROM item
--> { kind: 'book' | number | boolean | null; note: string | null }

--# when a schema combines or refers to other schemas
--# then oneOf is a union of its schemas
SELECT price FROM item
--> { price: { type: 'free' } | { type: 'paid'; amount: number } }

--# then a $ref to a definition takes the definition's type
SELECT owner FROM item
--> { owner: { code: string; home: { city: string | null } } }

--# then a oneOf uses the type written next to it
SELECT shape FROM item
--> { shape: { kind: 'circle'; radius: number } | { kind: 'square'; side: number } }

--# then an allOf takes the type of its schema
SELECT label FROM item
--> { label: { text: string } }
