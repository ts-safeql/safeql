--# setup

CREATE TABLE member (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  settings jsonb NOT NULL DEFAULT '{}'
);

CREATE TABLE item (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  meta jsonb
);

CREATE TABLE tag (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  label text NOT NULL UNIQUE,
  color text
);

INSERT INTO item (meta) VALUES ('{"keywords": ["sale", null], "blocks": [{}]}');
INSERT INTO item (meta) VALUES ('{"tag": {"id": 1}}'), (NULL);
INSERT INTO member (settings) VALUES ('{"page_size": 20, "beta": true, "tags": ["x"]}'), ('{}');

--# when jsonb is expanded into rows
--# then jsonb_each() in FROM gives a string key and an any value
SELECT a.id, kv.key, kv.value
FROM member a
CROSS JOIN LATERAL jsonb_each(a.settings) AS kv
--> { id: number; key: string; value: any }

--# then a LEFT JOIN to jsonb_each_text() makes the key and value nullable
SELECT p.id, kv.key, kv.value
FROM item p
LEFT JOIN LATERAL jsonb_each_text(p.meta) AS kv ON true
--> { id: number; key: string | null; value: string | null }

--# then jsonb_array_elements() in FROM gives any elements
SELECT p.id, el.value AS element
FROM item p
CROSS JOIN LATERAL jsonb_array_elements(p.meta -> 'blocks') AS el
--> { id: number; element: any }

--# then jsonb_array_elements_text() in SELECT is a nullable string
SELECT p.id, jsonb_array_elements_text(p.meta -> 'keywords') AS keyword
FROM item p
--> { id: number; keyword: string | null }

--# then jsonb_object_keys() in SELECT is a nullable string
SELECT DISTINCT jsonb_object_keys(a.settings) AS key
FROM member a
--> { key: string | null }
--~ key is never null: an object key is never NULL

--# then jsonb_path_query() in SELECT is any
SELECT a.id, jsonb_path_query(a.settings, '$.tags[*]') AS tag
FROM member a
--> { id: number; tag: any }

--# when jsonb is turned into a record
--# then jsonb_to_record() columns are nullable
SELECT r.theme, r.page_size, r.beta
FROM member a
CROSS JOIN LATERAL jsonb_to_record(a.settings) AS r(theme text, page_size int, beta boolean)
--> { theme: string | null; page_size: number | null; beta: boolean | null }

--# then jsonb_to_recordset() columns are nullable
SELECT b.kind, b.body
FROM item p
CROSS JOIN LATERAL jsonb_to_recordset(p.meta -> 'blocks') AS b(kind text, body text)
--> { kind: string | null; body: string | null }

--# then jsonb_populate_record() of a table type makes every column nullable
SELECT (jsonb_populate_record(NULL::tag, p.meta -> 'tag')).*
FROM item p
--> { id: number | null; label: string | null; color: string | null }
