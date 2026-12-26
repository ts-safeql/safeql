--# setup
CREATE TABLE test (
  item integer NOT NULL
);

CREATE TABLE member (
  id integer PRIMARY KEY,
  first_name text NOT NULL,
  last_name text
);

CREATE TABLE team (
  id integer PRIMARY KEY,
  lead_id integer
);

CREATE TABLE tag (
  label text NOT NULL
);

CREATE FUNCTION return_nothing()
RETURNS SETOF test
LANGUAGE sql AS $$ SELECT * FROM test WHERE false $$;

CREATE FUNCTION member_names()
RETURNS TABLE (member_id integer, name text, surname text)
LANGUAGE sql STABLE AS $$ SELECT id, first_name, last_name FROM member $$;

CREATE FUNCTION members_named(p_name text)
RETURNS SETOF member
LANGUAGE sql STABLE
BEGIN ATOMIC
  SELECT * FROM member WHERE first_name = p_name;
END;

CREATE FUNCTION members_after(integer)
RETURNS SETOF member
LANGUAGE sql STABLE AS $$ SELECT * FROM member WHERE id > $1 $$;

CREATE FUNCTION names_by(p_id integer)
RETURNS TABLE (name text)
LANGUAGE sql STABLE AS $$ SELECT first_name FROM member WHERE id = p_id $$;

CREATE FUNCTION names_by(p_name text)
RETURNS TABLE (name text)
LANGUAGE sql STABLE AS $$ SELECT last_name FROM member WHERE first_name = p_name $$;

CREATE FUNCTION member_surnames(OUT member_id integer, OUT surname text)
RETURNS SETOF record
LANGUAGE sql STABLE AS $$ SELECT id, last_name FROM member $$;

CREATE FUNCTION counted_members()
RETURNS SETOF member
LANGUAGE sql AS $$ SELECT count(*) FROM member; SELECT * FROM member $$;

CREATE VIEW named_member AS SELECT id, first_name FROM member;

CREATE FUNCTION named_members()
RETURNS TABLE (id integer, name text)
LANGUAGE sql STABLE AS $$ SELECT id, first_name FROM named_member $$;

CREATE FUNCTION first_names_of_members()
RETURNS SETOF text
LANGUAGE sql STABLE AS $$ SELECT name FROM member_names() $$;

CREATE FUNCTION touched_members()
RETURNS SETOF member
LANGUAGE sql AS $$ UPDATE member SET first_name = first_name RETURNING * $$;

CREATE FUNCTION wide_member_ids()
RETURNS TABLE (id bigint, rank numeric)
LANGUAGE sql STABLE AS $$ SELECT id, 1 FROM member $$;

CREATE FUNCTION names_after(p_id integer)
RETURNS TABLE (id integer, later text)
LANGUAGE sql AS $$
  SELECT m.id, (SELECT a.later FROM names_after(m.id) a LIMIT 1)
  FROM member m
  WHERE m.id > p_id
$$;

CREATE FUNCTION null_tags()
RETURNS SETOF tag
LANGUAGE sql STABLE AS $$ SELECT ROW(NULL)::tag $$;

CREATE FUNCTION untyped_null_tags()
RETURNS SETOF tag
LANGUAGE sql STABLE AS $$ SELECT ROW(NULL) $$;

CREATE FUNCTION first_name_tags()
RETURNS SETOF tag
LANGUAGE sql STABLE AS $$ SELECT ROW(first_name)::tag FROM member $$;

CREATE FUNCTION empty_tags()
RETURNS SETOF tag
LANGUAGE sql STABLE AS $$ SELECT NULL::tag $$;

CREATE FUNCTION null_labels()
RETURNS SETOF record
LANGUAGE sql STABLE AS $$ SELECT NULL::text $$;

CREATE FUNCTION unnamed_members()
RETURNS SETOF member
LANGUAGE sql STABLE AS $$ SELECT ROW(id, NULL, last_name)::member FROM member $$;

INSERT INTO member VALUES (1, 'Ada', NULL), (2, 'Alan', 'Turing');
INSERT INTO team VALUES (1, 1), (2, NULL);

--# when a SQL function returns setof a table
--# then the table's not-null column is non-null
SELECT * FROM return_nothing()
--> { item: number }

--# then a BEGIN ATOMIC body keeps the table's nullability
SELECT * FROM members_named('Ada')
--> { id: number; first_name: string; last_name: string | null }

--# then a body filtered by $1 keeps the table's nullability
SELECT * FROM members_after(0)
--> { id: number; first_name: string; last_name: string | null }

--# when a SQL function returns TABLE
--# then each declared column takes the nullability of the body's column
SELECT member_id, name, surname FROM member_names()
--> { member_id: number; name: string; surname: string | null }

--# when a SQL function has OUT parameters
--# then each OUT column takes the nullability of the body's column
SELECT * FROM member_surnames()
--> { member_id: number; surname: string | null }

--# when a SQL function reads a view or calls another SQL function
--# then the view's not-null column is non-null
SELECT * FROM named_members()
--> { id: number; name: string }

--# then the called function's not-null column is non-null
SELECT * FROM first_names_of_members()
--> { first_names_of_members: string }

--# when a SQL function's body is an UPDATE with RETURNING
--# then the columns keep the table's nullability
SELECT * FROM touched_members()
--> { id: number; first_name: string; last_name: string | null }

--# when a SQL function's body has several statements
--# then the columns take the nullability of the last one
SELECT * FROM counted_members()
--> { id: number; first_name: string; last_name: string | null }

--# when a SQL function has overloads
--# then each overload reads its own body
SELECT a.name AS first, b.name AS last FROM names_by(2) AS a, names_by('Ada') AS b
--> { first: string; last: string | null }

--# when a SQL function is left joined
--# then the function's not-null column is nullable
SELECT t.id, m.first_name FROM team t LEFT JOIN LATERAL members_after(t.lead_id) AS m ON true
--> { id: number; first_name: string | null }

--# when a SQL function declares wider types than its body's columns
--# then each column takes the declared type and the body's nullability
SELECT * FROM wide_member_ids()
--> { id: string; rank: string }

--# when a SQL function calls itself in a subquery
--# then only the column the call gives is nullable
SELECT * FROM names_after(0)
--> { id: number; later: string | null }

--# when a SQL function's body returns one value of its row type
--# then a field built from NULL is nullable
SELECT label FROM null_tags()
--> { label: string | null }

--# then a field of an untyped row built from NULL is nullable
SELECT label FROM untyped_null_tags()
--> { label: string | null }

--# then a field built from a not-null column is non-null
SELECT label FROM first_name_tags()
--> { label: string }

--# then the fields of a row value it can't take apart are nullable
SELECT label FROM empty_tags()
--> { label: string | null }

--# then each field takes the nullability of its own expression
SELECT * FROM unnamed_members()
--> { id: number; first_name: string | null; last_name: string | null }

--# then the whole row of a one-field row type is a row, not its field
SELECT to_jsonb(t) AS doc FROM null_tags() t
--> { doc: { label: string | null } }

--# when a SQL function returns records with a one-column definition list
--# then the whole row is a row of that column, not the column
SELECT to_jsonb(t) AS doc FROM null_labels() AS t(label text)
--> { doc: { label: string | null } }
