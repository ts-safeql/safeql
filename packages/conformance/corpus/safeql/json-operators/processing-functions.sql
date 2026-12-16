--# setup

CREATE DOMAIN handle AS text CHECK (VALUE ~ '^[a-z0-9_]+$');

CREATE TABLE member (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  handle handle NOT NULL,
  bio text,
  settings jsonb NOT NULL DEFAULT '{}',
  profile json
);

CREATE TABLE item (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  member_id int NOT NULL REFERENCES member (id),
  title text NOT NULL,
  rating numeric(3, 1),
  meta jsonb
);

INSERT INTO member (handle, profile) VALUES ('a', '{"links": [1]}');

--# when a jsonb processing function is called
--# then jsonb_typeof() is a string and jsonb_array_length() is nullable
SELECT jsonb_typeof(a.settings) AS kind, jsonb_typeof(p.meta) AS meta_kind, jsonb_array_length(p.meta) AS meta_length
FROM item p
JOIN member a ON a.id = p.member_id
WHERE jsonb_typeof(p.meta) = 'array'
--> { kind: string; meta_kind: string; meta_length: number | null }
--~ meta_length is never null: WHERE keeps only the rows whose meta is an array

--# then json_typeof() and json_array_length() of a nullable column are nullable
SELECT json_typeof(a.profile) AS kind, json_array_length(a.profile -> 'links') AS links
FROM member a
--> { kind: string | null; links: number | null }

--# then jsonb_set() and jsonb_insert() are any
SELECT
  jsonb_set(a.settings, '{theme}', '"dark"') AS dark,
  jsonb_set(a.settings, '{notify}', to_jsonb(a.handle), false) AS notify,
  jsonb_insert(a.settings, '{tags,0}', '"new"') AS tagged
FROM member a
--> { dark: any; notify: any; tagged: any }

--# then jsonb_set_lax() is any
SELECT jsonb_set_lax(a.settings, '{bio}', to_jsonb(a.bio), true, 'delete_key') AS with_bio
FROM member a
--> { with_bio: any }

--# then jsonb_strip_nulls() is any and jsonb_pretty() is a non-null string
SELECT jsonb_strip_nulls(p.meta) AS meta, jsonb_pretty(a.settings) AS pretty, json_strip_nulls(a.profile) AS profile
FROM item p
JOIN member a ON a.id = p.member_id
--> { meta: any; pretty: string; profile: any }

--# then the extract_path functions are any and the _text forms nullable strings
SELECT
  jsonb_extract_path(a.settings, 'notify', 'email') AS email,
  jsonb_extract_path_text(a.settings, 'theme') AS theme,
  json_extract_path_text(a.profile, 'avatar') AS avatar
FROM member a
--> { email: any; theme: string | null; avatar: string | null }

--# then jsonpath queries are any and jsonpath tests nullable booleans
SELECT
  jsonb_path_query_first(a.settings, '$.notify.*') AS first_notify,
  jsonb_path_query_array(a.settings, '$.tags[*]') AS tags,
  jsonb_path_exists(a.settings, '$.beta') AS has_beta,
  jsonb_path_match(a.settings, 'exists($.beta)') AS beta_match
FROM member a
--> { first_notify: any; tags: any; has_beta: boolean | null; beta_match: boolean | null }
--~ has_beta is never null: exists on a not-null settings document is true or false
--~ beta_match is never null: exists on a not-null settings document is true or false

--# then jsonb_array_length() and jsonb_typeof() of built values are nullable
SELECT jsonb_array_length(jsonb_build_array(p.id, p.title)) AS n, jsonb_typeof(to_jsonb(p.rating)) AS rating_kind
FROM item p
--> { n: number | null; rating_kind: string | null }
--~ n is never null: jsonb_build_array() always builds an array
