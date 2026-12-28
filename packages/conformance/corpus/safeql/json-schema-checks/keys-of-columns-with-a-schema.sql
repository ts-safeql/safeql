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
