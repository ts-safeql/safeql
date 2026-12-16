--# setup

CREATE DOMAIN handle AS text CHECK (VALUE ~ '^[a-z0-9_]+$');

CREATE TABLE member (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  handle handle NOT NULL,
  settings jsonb NOT NULL DEFAULT '{}'
);

CREATE TABLE item (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  member_id int NOT NULL REFERENCES member (id),
  meta jsonb
);

CREATE FUNCTION jsonb_has_text(doc jsonb, key text) RETURNS boolean
  LANGUAGE sql IMMUTABLE AS $$ SELECT doc ? key AND jsonb_typeof(doc -> key) = 'string' $$;
CREATE OPERATOR ~? (LEFTARG = jsonb, RIGHTARG = text, FUNCTION = jsonb_has_text);

INSERT INTO member (handle, settings) VALUES ('ann', '{"page_size": "big"}');

--# when a jsonb operator tests, trims or merges a document
--# then containment and key tests on a NOT NULL column are boolean
SELECT
  a.settings @> '{"beta": true}' AS beta,
  '{"beta": true}' <@ a.settings AS beta_again,
  a.settings ? 'theme' AS has_theme,
  a.settings ?| ARRAY['a', 'b'] AS has_any,
  a.settings ?& ARRAY['a', 'b'] AS has_all
FROM member a
--> { beta: boolean; beta_again: boolean; has_theme: boolean; has_any: boolean; has_all: boolean }

--# then containment and key tests on a nullable column are nullable booleans
SELECT p.id, p.meta @> '{"draft": false}' AS ready, p.meta ? 'seo' AS has_seo
FROM item p
--> { id: number; ready: boolean | null; has_seo: boolean | null }

--# then #- and - are any
SELECT a.settings #- '{notify,email}' AS without_email, a.settings - 'theme' AS without_theme, a.settings - ARRAY['a', 'b'] AS trimmed
FROM member a
--> { without_email: any; without_theme: any; trimmed: any }

--# then || of two jsonb values is any
SELECT a.settings || jsonb_build_object('handle', a.handle) AS merged, p.meta || '{"x": 1}' AS meta
FROM item p
JOIN member a ON a.id = p.member_id
--> { merged: any; meta: any }

--# then jsonpath @? and @@ are nullable booleans
SELECT a.settings @? '$.notify ? (@.email == true)' AS wants_email, a.settings @@ '$.page_size > 10' AS big_pages
FROM member a
--> { wants_email: boolean | null; big_pages: boolean | null }
--~ wants_email is never null: @? of a not-null document is true or false

--# then a user-defined operator on jsonb is a nullable boolean
SELECT a.id, a.settings ~? 'theme' AS has_text_theme
FROM member a
--> { id: number; has_text_theme: boolean | null }
--~ has_text_theme is never null: settings is not null, and ? is false for a missing key, which makes the AND false
