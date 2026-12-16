--# setup

CREATE TABLE member (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  settings jsonb NOT NULL DEFAULT '{}',
  profile json
);

CREATE TABLE item (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  member_id int NOT NULL REFERENCES member (id),
  title text NOT NULL,
  meta jsonb
);

CREATE DOMAIN settings_doc AS jsonb CHECK (jsonb_typeof(VALUE) = 'object');
CREATE TABLE member_pref (
  member_id int PRIMARY KEY REFERENCES member (id),
  doc settings_doc NOT NULL,
  extra settings_doc
);

--# when a value is read out of a JSON document
--# then -> on a jsonb column is any and ->> a nullable string
SELECT a.settings -> 'theme' AS theme, a.settings ->> 'theme' AS theme_text
FROM member a
--> { theme: any; theme_text: string | null }

--# then -> on a nullable column is any and ->> a nullable string
SELECT p.meta -> 'seo' AS seo, p.meta ->> 'canonical' AS canonical
FROM item p
--> { seo: any; canonical: string | null }

--# then -> and ->> on a json column are typed like on jsonb
SELECT a.profile -> 'avatar' AS avatar, a.profile ->> 'avatar' AS avatar_text
FROM member a
--> { avatar: any; avatar_text: string | null }

--# then an integer index with -> and ->> is typed like a key
SELECT p.meta -> 0 AS first, p.meta ->> -1 AS last_text
FROM item p
--> { first: any; last_text: string | null }

--# then #> is any and #>> is a nullable string
SELECT a.settings #> '{notify,email}' AS email, a.settings #>> '{notify,email}' AS email_text
FROM member a
--> { email: any; email_text: string | null }

--# then ->> filtered by IS NOT NULL in WHERE is a non-null string
SELECT p.id, p.meta ->> 'canonical' AS canonical
FROM item p
WHERE p.meta ->> 'canonical' IS NOT NULL
--> { id: number; canonical: string }

--# then ->> on jsonb_build_object() of columns is a nullable string
SELECT jsonb_build_object('id', p.id, 'title', p.title) -> 'title' AS title, jsonb_build_object('id', p.id) ->> 'id' AS id_text
FROM item p
--> { title: any; id_text: string | null }
--~ id_text is never null: the object always holds id, and p.id is not null

--# then -> and ->> on jsonb_agg() are typed like on a column
SELECT jsonb_agg(p.title) -> 0 AS first_title, jsonb_agg(p.id) ->> 0 AS first_id
FROM item p
--> { first_title: any; first_id: string | null }

--# then -> and ->> on a jsonb domain are typed like on jsonb
SELECT ap.doc -> 'layout' AS layout, ap.doc ->> 'layout' AS layout_text, ap.extra ->> 'layout' AS extra_layout
FROM member_pref ap
--> { layout: any; layout_text: string | null; extra_layout: string | null }

--# then COALESCE with a text fallback makes ->> a string
SELECT coalesce(p.meta ->> 'canonical', p.title) AS canonical, coalesce(p.meta -> 'seo', '{}') AS seo
FROM item p
--> { canonical: string; seo: any }

--# then ->> on a scalar subquery is a nullable string
SELECT (SELECT a.settings FROM member a WHERE a.id = p.member_id) ->> 'theme' AS theme
FROM item p
--> { theme: string | null }

--# then jsonb subscripts are any
SELECT a.settings['theme'] AS theme, a.settings['notify']['email'] AS email, p.meta[0] AS first
FROM item p
JOIN member a ON a.id = p.member_id
--> { theme: any; email: any; first: any }

--# when a key is read out of a constant document
--# then ->> of a missing key is a nullable string
SELECT '{}'::jsonb ->> 'x' AS v
--> { v: string | null }

--# then ->> of a present key is a string
SELECT '{"a": {"b": 1}}'::jsonb ->> 'a'
--> { '?column?': string }

--# then #>> of a present path is a string
SELECT '{"a": {"b": 1}}'::jsonb #>> '{a,b}'
--> { '?column?': string }

--# then ->> on jsonb_build_object() of literals is a string
SELECT jsonb_build_object('name', 'value') ->> 'name'
--> { '?column?': string }
