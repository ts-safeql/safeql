--# setup

CREATE TABLE member (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  name text NOT NULL,
  email text,
  settings jsonb NOT NULL DEFAULT '{}'
);

CREATE TABLE item (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  member_id int NOT NULL REFERENCES member (id),
  title text NOT NULL,
  tags text[] NOT NULL DEFAULT '{}'
);

CREATE VIEW item_doc AS
SELECT i.id, jsonb_build_object(
  'title', i.title,
  'owner', jsonb_build_object('name', m.name, 'email', m.email),
  'tags', to_jsonb(i.tags)
) AS doc
FROM item i
JOIN member m ON m.id = i.member_id;

INSERT INTO member (name, email) VALUES ('Ada', 'ada@example.com'), ('Bob', NULL);
INSERT INTO item (member_id, title, tags) VALUES (1, 'First', '{a,b}'), (2, 'Second', '{}'), (1, 'Third', '{}');

--# when a key of built JSON is read
--# then -> has the type of the key and ->> is a string
SELECT d.doc -> 'title' AS title, d.doc ->> 'title' AS title_text
FROM item_doc d
--> { title: string; title_text: string }

--# then a key of a nested object is read by a chain or by a path
SELECT d.doc -> 'owner' ->> 'name' AS chained, d.doc #> '{owner,name}' AS path, d.doc #>> '{owner,name}' AS path_text
FROM item_doc d
--> { chained: string; path: string; path_text: string }

--# then a whole nested object keeps its keys
SELECT d.doc -> 'owner' AS owner
FROM item_doc d
--> { owner: { name: string; email: string | null } }

--# then a cast of ->> is not null
SELECT (to_jsonb(m) ->> 'id')::int AS id
FROM member m
--> { id: number }

--# then a key that is not known is any
SELECT d.doc -> 'missing' AS missing, d.doc ->> 'missing' AS missing_text
FROM item_doc d
--> { missing: any; missing_text: string | null }

--# then a key that is not constant is any
SELECT d.doc -> m.name AS value, d.doc ->> m.name AS value_text
FROM item_doc d
CROSS JOIN member m
--> { value: any; value_text: string | null }

--# when the value of the key can be null
--# then -> and ->> can be null
SELECT to_jsonb(m) -> 'email' AS email, to_jsonb(m) ->> 'email' AS email_text
FROM member m
--> { email: string | null; email_text: string | null }

--# then COALESCE replaces the null of ->> but not the JSON null of ->
SELECT coalesce(to_jsonb(m) -> 'email', to_jsonb(m.name)) AS email, coalesce(to_jsonb(m) ->> 'email', m.name) AS email_text
FROM member m
--> { email: string | null; email_text: string }

--# then a JSON null read by -> stays after a null check in WHERE
SELECT to_jsonb(m) -> 'email' AS email
FROM member m
WHERE to_jsonb(m) -> 'email' IS NOT NULL
--> { email: string | null }

--# then a key of an object that can be null can be null
SELECT d.doc -> 'owner' AS owner, d.doc -> 'owner' ->> 'name' AS name
FROM member m
LEFT JOIN item_doc d ON d.id = m.id + 1
--> { owner: { name: string; email: string | null } | null; name: string | null }

--# then a key of a nested object that can be null can be null
SELECT jsonb_build_object('item', to_jsonb(i)) -> 'item' ->> 'title' AS title
FROM member m
LEFT JOIN item i ON i.id = m.id + 2
--> { title: string | null }

--# when a key can be missing
--# then -> and ->> can be null
SELECT v.doc -> 'name' AS name, v.doc ->> 'name' AS name_text
FROM (
  SELECT CASE WHEN m.id = 1 THEN jsonb_build_object('name', m.name) ELSE '{}' END AS doc
  FROM member m
) v
--> { name: string | null; name_text: string | null }

--# then a key that only one branch of CASE has can be null
SELECT v.doc ->> 'name' AS name
FROM (
  SELECT CASE WHEN m.id = 1 THEN jsonb_build_object('name', m.name) ELSE jsonb_build_object('id', m.id) END AS doc
  FROM member m
) v
--> { name: string | null }

--# when an item of a JSON array is read
--# then it can be null, because the array can be shorter
SELECT jsonb_agg(i.title) -> 1 AS second, jsonb_agg(i.title) ->> -2 AS from_end, jsonb_agg(i.title) #> '{1}' AS path
FROM item i
GROUP BY i.member_id
--> { second: string | null; from_end: string | null; path: string | null }

--# then a key of the item can be null
SELECT jsonb_agg(jsonb_build_object('id', i.id)) -> 1 -> 'id' AS id
FROM item i
GROUP BY i.member_id
--> { id: number | null }

--# when the path is empty
--# then #>> '{}' turns a JSON string into text
SELECT to_jsonb(m.name) #>> '{}' AS name, to_jsonb(m) -> 'email' #>> '{}' AS email
FROM member m
--> { name: string; email: string | null }

--# when a key is read from a column of unknown JSON
--# then -> is any and ->> can be null
SELECT m.settings -> 'theme' AS theme, m.settings ->> 'theme' AS theme_text
FROM member m
--> { theme: any; theme_text: string | null }
