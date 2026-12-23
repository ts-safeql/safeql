--# setup
CREATE EXTENSION citext;
CREATE EXTENSION hstore;
CREATE EXTENSION ltree;
CREATE EXTENSION cube;
CREATE EXTENSION isn;
CREATE TABLE member (
  id integer PRIMARY KEY,
  first_name text NOT NULL,
  last_name text,
  email citext NOT NULL,
  alias citext,
  code citext,
  attrs hstore,
  path ltree NOT NULL,
  position cube,
  isbn isbn13
);
CREATE TABLE team (
  name text NOT NULL,
  lead_id integer,
  code citext
);

INSERT INTO member (id, first_name, email, path) VALUES (7, 'Ann', 'ann@example.com', 'top');
INSERT INTO team (name, lead_id) VALUES ('core', 7);

--# when extensions are installed and a query uses the built-in =
--# then a column compared with the built-in = in WHERE is non-null
SELECT last_name FROM member WHERE last_name = 'smith'
--> { last_name: string }

--# then a left joined column compared with = in WHERE is non-null
SELECT t.name, m.first_name
FROM team t
LEFT JOIN member m ON m.id = t.lead_id
WHERE m.first_name = 'ann'
--> { name: string; first_name: string }

--# then a WITH query filtering a left join on id has only last_name nullable
WITH leads AS (
  SELECT t.name, m.last_name
  FROM team t
  LEFT JOIN member m ON m.id = t.lead_id
  WHERE m.id = 7
)
SELECT name, last_name FROM leads
--> { name: string; last_name: string | null }

--# when extension types and operators are used
--# then a citext column compared with = in WHERE is non-null
SELECT alias FROM member WHERE alias = 'ann'
--> { alias: string }

--# then citext equals follows the nullability of its operands
SELECT email = 'A@B.C' AS same, alias = email AS alias_same FROM member
--> { same: boolean; alias_same: boolean | null }

--# when a citext column is compared with an IN list
--# then the comparison is non-null
SELECT email IN ('ann@example.com', 'bob@example.com') AS known FROM member
--> { known: boolean }

--# then IN resolves its operator after finding a common type
SELECT email IN ('ann@example.com', 'bob@example.com'::text) AS known FROM member
--> { known: boolean }

--# when two nullable citext codes are matched by an inner join
--# then the joined code is non-null with ON
SELECT m.code AS matched FROM member m JOIN team t ON m.code = t.code
--> { matched: string }

--# then the merged code is non-null with USING
SELECT code FROM member JOIN team USING (code)
--> { code: string }

--# then hstore -> and ? are nullable
SELECT attrs -> 'color' AS color, attrs ? 'size' AS has_size FROM member
--> { color: string | null; has_size: boolean | null }

--# then hstore defined() and akeys() are nullable
SELECT defined(attrs, 'color') AS has_color, akeys(attrs) AS keys FROM member
--> { has_color: boolean | null; keys: string[] | null }

--# then ltree <@, nlevel() and subpath() are nullable
SELECT path <@ 'top' AS under_top, nlevel(path) AS depth, subpath(path, 0, 1) AS head FROM member
--> { under_top: boolean | null; depth: number | null; head: string | null }
--~ under_top is never null: path is not null, and these ltree functions are strict
--~ depth is never null: path is not null, and these ltree functions are strict
--~ head is never null: path is not null, and these ltree functions are strict

--# then cube_distance() and <-> are nullable
SELECT cube_distance(position, cube(0)) AS d, position <-> cube(0) AS d2 FROM member
--> { d: number | null; d2: number | null }

--# then an isbn13 column and is_valid() are nullable
SELECT isbn, is_valid(isbn) AS ok FROM member
--> { isbn: string | null; ok: boolean | null }

--# then a left joined citext email and lower(email) are nullable
SELECT t.name, m.email, lower(m.email) AS lowered
FROM team t
LEFT JOIN member m ON m.id = t.lead_id
--> { name: string; email: string | null; lowered: string | null }

--# then hstore each() in FROM gives a string key and a nullable value
SELECT m.id, kv.key, kv.value FROM member m, each(m.attrs) AS kv
--> { id: number; key: string; value: string | null }
