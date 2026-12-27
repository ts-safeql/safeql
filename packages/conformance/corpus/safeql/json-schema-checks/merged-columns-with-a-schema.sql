--# max_version 189999

--# setup
CREATE EXTENSION pg_jsonschema;

CREATE TABLE member (
  id int PRIMARY KEY,
  email text,
  profile jsonb NOT NULL CHECK (jsonb_matches_schema('{
    "type": "object",
    "properties": { "name": { "type": "string" }, "age": { "type": "integer" } },
    "required": ["name"]
  }', profile)),
  theme jsonb NOT NULL CHECK (jsonb_matches_schema('{
    "type": "object",
    "properties": { "email": { "type": "string" }, "size": { "type": "integer" } },
    "additionalProperties": false
  }', theme))
);

INSERT INTO member VALUES
  (1, NULL, '{"name": "Ann", "id": "hidden"}', '{}'),
  (2, 'bob@example.com', '{"name": "Bob", "age": 3}', '{"email": "b", "size": 2}');

--# when a column with a schema that allows other keys is merged
--# then keys outside the schema can overwrite the left side, so it is any
SELECT jsonb_build_object('id', id) || profile AS doc FROM member
--> { doc: any }

--# then the column can still take keys from the right side
SELECT profile || jsonb_build_object('age', email) AS doc FROM member
--> { doc: { name: string; age: string | null } }

--# when a column with a schema that allows no other keys is merged
--# then a key that the right side can leave out keeps the left value
SELECT jsonb_build_object('email', id) || theme AS doc FROM member
--> { doc: { email: number | string; size?: number } }

--# then a null under a key it can leave out stays in the type
SELECT jsonb_build_object('email', email) || theme AS doc FROM member
--> { doc: { email: string | null; size?: number } }

--# when a key is removed from a column with a schema
--# then the other keys keep their types
SELECT profile - 'name' AS doc FROM member
--> { doc: { age?: number } }
