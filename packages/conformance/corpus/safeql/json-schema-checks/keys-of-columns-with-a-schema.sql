--# max_version 189999

--# setup
CREATE EXTENSION pg_jsonschema;

CREATE TABLE member (
  id int PRIMARY KEY,
  profile jsonb NOT NULL CHECK (jsonb_matches_schema('{
    "type": "object",
    "properties": {
      "name": { "type": "string" },
      "email": { "type": ["string", "null"] },
      "age": { "type": "integer" },
      "role": { "enum": ["admin", "guest"] }
    },
    "required": ["name", "email", "role"]
  }', profile))
);

CREATE TABLE item (
  id int PRIMARY KEY,
  detail jsonb NOT NULL CHECK (jsonb_matches_schema('{
    "type": "object",
    "properties": {
      "color": { "type": "string" },
      "box": {
        "type": "object",
        "properties": { "width": { "type": "number" } },
        "required": ["width"],
        "additionalProperties": false
      }
    },
    "required": ["color", "box"],
    "additionalProperties": false
  }', detail)),
  price jsonb NOT NULL CHECK (jsonb_matches_schema('{
    "type": "object",
    "oneOf": [
      { "properties": { "kind": { "const": "free" } }, "required": ["kind"], "additionalProperties": false },
      { "properties": { "kind": { "const": "paid" }, "amount": { "type": "number" } }, "required": ["kind", "amount"], "additionalProperties": false }
    ]
  }', price)),
  labels jsonb NOT NULL CHECK (jsonb_matches_schema('{
    "type": "object",
    "properties": { "main": { "type": "string" } },
    "patternProperties": { "^x_": { "type": "string" } },
    "additionalProperties": false
  }', labels))
);

INSERT INTO item VALUES
  (1, '{"color": "red", "box": {"width": 2}}', '{"kind": "free"}', '{"main": "new", "x_shelf": "top"}'),
  (2, '{"color": "blue", "box": {"width": 1.5}}', '{"kind": "paid", "amount": 9}', '{}');

INSERT INTO member VALUES
  (1, '{"name": "Ann", "email": null, "role": "admin", "nick": "A"}'),
  (2, '{"name": "Bob", "email": "bob@example.com", "role": "guest", "age": 3}');

--# when a required key is read from a column with a schema
--# then -> has the type from the schema and ->> is a string
SELECT profile -> 'name' AS name, profile ->> 'name' AS name_text, profile -> 'role' AS role FROM member
--> { name: string; name_text: string; role: 'admin' | 'guest' }

--# then a key whose value can be null can be null
SELECT profile -> 'email' AS email, profile ->> 'email' AS email_text FROM member
--> { email: string | null; email_text: string | null }

--# when an optional key is read
--# then it can be null
SELECT profile -> 'age' AS age, (profile ->> 'age')::int AS age_number FROM member
--> { age: number | null; age_number: number | null }

--# when a key outside the schema is read
--# then it is any
SELECT profile -> 'nick' AS nick, profile ->> 'nick' AS nick_text FROM member
--> { nick: any; nick_text: string | null }

--# when a key that the schema forbids is read
--# then it is null, and ->> keeps the type of text
SELECT detail -> 'colour' AS colour, detail ->> 'colour' AS colour_text FROM item
--> { colour: null; colour_text: string | null }

--# then a forbidden key of a nested object is null
SELECT detail -> 'box' -> 'height' AS chained, detail #> '{box,height}' AS path FROM item
--> { chained: null; path: null }

--# then a key below a forbidden key is null
SELECT detail -> 'bx' -> 'width' AS chained, detail #> '{bx,width}' AS path FROM item
--> { chained: null; path: null }

--# then a key that only some of the objects forbid can be null
SELECT price -> 'amount' AS amount FROM item
--> { amount: number | null }

--# then a check in WHERE removes that null
SELECT price -> 'amount' AS amount FROM item WHERE price -> 'amount' IS NOT NULL
--> { amount: number }

--# then COALESCE takes only the type of its fallback
SELECT coalesce(detail -> 'colour', jsonb_build_object('fallback', 1)) AS value FROM item
--> { value: { fallback: number } }

--# then COALESCE of two forbidden keys is null
SELECT coalesce(detail -> 'colour', detail -> 'size') AS value FROM item
--> { value: null }

--# then it is null in a VALUES list too
SELECT v.value FROM item CROSS JOIN LATERAL (VALUES (detail -> 'colour')) AS v (value)
--> { value: null }

--# then a key that patternProperties can allow is any
SELECT labels -> 'x_shelf' AS shelf FROM item
--> { shelf: any }
