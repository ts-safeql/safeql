--# max_version 189999
--# options {"overrides":{"types":{"jsonb":"Json"}}}

--# setup
CREATE EXTENSION pg_jsonschema;

CREATE TABLE member (
  id int PRIMARY KEY,
  profile jsonb NOT NULL CHECK (jsonb_matches_schema('{
    "type": "object",
    "properties": { "name": { "type": "string" }, "age": { "type": "integer" } },
    "required": ["name"]
  }', profile))
);

CREATE TABLE item (
  id int PRIMARY KEY,
  detail jsonb NOT NULL CHECK (jsonb_matches_schema('{
    "type": "object",
    "properties": { "color": { "type": "string" } },
    "required": ["color"],
    "additionalProperties": false
  }', detail))
);

INSERT INTO item VALUES (1, '{"color": "red"}');

INSERT INTO member VALUES (1, '{"name": "Ann"}'), (2, '{"name": "Bob", "age": 3}');

--# when jsonb has an override and a column with a schema is changed
--# then the override wins over the schema
SELECT profile || jsonb_build_object('age', 1) AS merged, profile - 'name' AS trimmed FROM member
--> { merged: Json; trimmed: Json }

--# then it wins for a key read with -> too, but not with ->>
SELECT profile -> 'name' AS name, profile ->> 'name' AS name_text, profile -> 'age' AS age FROM member
--> { name: Json; name_text: string; age: Json | null }

--# then JSON built in the query keeps its own type
SELECT jsonb_build_object('id', id) || jsonb_build_object('age', 1) AS doc FROM member
--> { doc: { id: number; age: number } }

--# when jsonb has an override and a key that the schema forbids is read
--# then it is null, as there is no JSON to override
SELECT detail -> 'colour' AS colour FROM item
--> { colour: null }

--# then the override wins in a COALESCE with other JSON
SELECT coalesce(detail -> 'colour', to_jsonb(1)) AS value FROM item
--> { value: Json }
