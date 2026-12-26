--# setup
CREATE TABLE member (
  id integer PRIMARY KEY,
  first_name text NOT NULL,
  last_name text
);

CREATE TABLE team (
  id integer PRIMARY KEY,
  name text NOT NULL,
  lead_id integer
);

CREATE TABLE note (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  body text NOT NULL
);

CREATE TABLE tag (
  label text NOT NULL
);

CREATE FUNCTION member_count()
RETURNS bigint
LANGUAGE sql STABLE AS $$ SELECT count(*) FROM member $$;

CREATE FUNCTION is_member(p_id integer)
RETURNS boolean
LANGUAGE sql STABLE AS $$ SELECT EXISTS (SELECT 1 FROM member WHERE id = p_id) $$;

CREATE FUNCTION member_names()
RETURNS json
LANGUAGE sql STABLE AS $$ SELECT coalesce(json_agg(first_name), '[]') FROM member $$;

CREATE FUNCTION first_name_of(p_id integer)
RETURNS text
LANGUAGE sql STABLE AS $$ SELECT first_name FROM member WHERE id = p_id $$;

CREATE FUNCTION first_name_or_unknown(p_id integer)
RETURNS text
LANGUAGE sql STABLE AS $$ SELECT coalesce((SELECT first_name FROM member WHERE id = p_id), 'unknown') $$;

CREATE FUNCTION max_id_after(p_id integer)
RETURNS integer
LANGUAGE sql STABLE AS $$ SELECT max(id) FROM member WHERE id > p_id $$;

CREATE FUNCTION counted_page(p_size integer)
RETURNS bigint
LANGUAGE sql STABLE AS $$ SELECT count(*) FROM member LIMIT p_size $$;

CREATE FUNCTION second_count()
RETURNS bigint
LANGUAGE sql STABLE AS $$ SELECT count(*) FROM member OFFSET 1 $$;

CREATE FUNCTION large_member_count()
RETURNS bigint
LANGUAGE sql STABLE AS $$ SELECT count(*) FROM member HAVING count(*) > 1000 $$;

CREATE FUNCTION team_size(p_lead integer)
RETURNS bigint
LANGUAGE sql STABLE AS $$ SELECT count(*) FROM team WHERE lead_id = p_lead GROUP BY lead_id $$;

CREATE FUNCTION joined_team_name()
RETURNS text
LANGUAGE sql STABLE AS $$ SELECT t.name FROM (SELECT 1 AS id) one JOIN team t ON t.id = -one.id $$;

CREATE FUNCTION one_except(p_id integer)
RETURNS integer
LANGUAGE sql STABLE AS $$ SELECT 1 EXCEPT SELECT p_id $$;

CREATE FUNCTION add_note(p_body text)
RETURNS integer
LANGUAGE sql AS $$ INSERT INTO note (body) VALUES (p_body) RETURNING id $$;

CREATE FUNCTION add_member(p_id integer)
RETURNS integer
LANGUAGE sql AS $$ INSERT INTO member VALUES (p_id, 'new') ON CONFLICT DO NOTHING RETURNING id $$;

CREATE FUNCTION rename_team(p_id integer, p_name text)
RETURNS text
LANGUAGE sql AS $$ UPDATE team SET name = p_name WHERE id = p_id RETURNING name $$;

CREATE FUNCTION remove_team(p_id integer)
RETURNS text
LANGUAGE sql AS $$ DELETE FROM team WHERE id = p_id RETURNING name $$;

CREATE FUNCTION noted_member_count()
RETURNS bigint
LANGUAGE sql AS $$ INSERT INTO note (body) VALUES ('counted'); SELECT count(*) FROM member $$;

CREATE FUNCTION noted_first_name(p_id integer)
RETURNS text
LANGUAGE sql AS $$ SELECT count(*) FROM member; SELECT first_name FROM member WHERE id = p_id $$;

CREATE FUNCTION touch_teams()
RETURNS void
LANGUAGE sql AS $$ SELECT 1 $$;

CREATE FUNCTION atomic_member_count()
RETURNS bigint
LANGUAGE sql STABLE
BEGIN ATOMIC
  SELECT count(*) FROM member;
END;

CREATE FUNCTION returned_member_count()
RETURNS bigint
LANGUAGE sql STABLE
RETURN (SELECT count(*) FROM member);

CREATE FUNCTION plpgsql_member_count()
RETURNS bigint
LANGUAGE plpgsql STABLE AS $$ BEGIN RETURN (SELECT count(*) FROM member); END $$;

CREATE FUNCTION doubled_member_count()
RETURNS bigint
LANGUAGE sql STABLE AS $$ SELECT member_count() * 2 $$;

CREATE FUNCTION count_down(p_from integer, p_end integer)
RETURNS integer
LANGUAGE sql STABLE AS $$ SELECT CASE WHEN p_from < 1 THEN p_end ELSE count_down(p_from - 1, p_end) END $$;

CREATE FUNCTION one_member()
RETURNS member
LANGUAGE sql STABLE AS $$ SELECT 1, 'Ada'::text, NULL::text $$;

CREATE FUNCTION no_tag()
RETURNS tag
LANGUAGE sql STABLE AS $$ SELECT NULL::tag $$;

CREATE FUNCTION id_range(OUT low integer, OUT high integer)
LANGUAGE sql STABLE AS $$ SELECT min(id), 100 FROM team $$;

CREATE DOMAIN label AS text NOT NULL;

CREATE FUNCTION team_label(p_id integer)
RETURNS label
LANGUAGE sql STABLE AS $$ SELECT name::label FROM team WHERE id = p_id $$;

CREATE FUNCTION initial(p_name text)
RETURNS text
LANGUAGE sql IMMUTABLE AS $$ SELECT nullif(left(p_name, 1), 'A') $$;

CREATE TABLE badge (
  name text NOT NULL,
  letter text GENERATED ALWAYS AS (initial(name)) STORED
);

INSERT INTO badge (name) VALUES ('Ada');

CREATE OR REPLACE FUNCTION initial(p_name text)
RETURNS text
LANGUAGE sql IMMUTABLE AS $$ SELECT coalesce(left(p_name, 1), '?') $$;

CREATE TYPE mood AS ENUM ('calm');

CREATE FUNCTION mood(text)
RETURNS text
LANGUAGE sql IMMUTABLE AS $$ SELECT 'calm' $$;

CREATE VIEW member_total AS SELECT member_count() AS total, first_name_of(-1) AS missing;

INSERT INTO member VALUES (1, 'Ada', NULL), (2, 'Alan', 'Turing');

--# when a SQL function's body always returns one row
--# then a count and an EXISTS test are non-null
SELECT member_count() AS members, is_member(1) AS known
--> { members: string; known: boolean }

--# then a COALESCE around an aggregate or a lookup is non-null
SELECT member_names() AS names, first_name_or_unknown(-1) AS name
--> { names: any; name: string }

--# then an aggregate of no rows is nullable
SELECT max_id_after(0) AS found, max_id_after(1000000) AS missing
--> { found: number | null; missing: number | null }
--~ found is never null: member has an id above 0

--# then the function is non-null in FROM too
SELECT total FROM member_count() AS total
--> { total: string }

--# when a SQL function's body can return no row
--# then a WHERE or a join makes the value nullable
SELECT first_name_of(-1) AS name, joined_team_name() AS team
--> { name: string | null; team: string | null }

--# then LIMIT or OFFSET makes the value nullable
SELECT counted_page(0) AS page, second_count() AS second
--> { page: string | null; second: string | null }

--# then HAVING or GROUP BY makes the value nullable
SELECT large_member_count() AS large, team_size(-1) AS size
--> { large: string | null; size: string | null }

--# then EXCEPT makes the value nullable
SELECT one_except(2) AS kept, one_except(1) AS removed
--> { kept: number | null; removed: number | null }
--~ kept is never null: 1 is left when 2 is taken away

--# when a SQL function's body writes a row and returns it
--# then an INSERT of one row is non-null
SELECT add_note('hi') AS id
--> { id: number }

--# then an INSERT that can skip the row is nullable
SELECT add_member(-1) AS added, add_member(1) AS skipped
--> { added: number | null; skipped: number | null }
--~ added is never null: member has no id below 0

--# then an UPDATE and a DELETE that can match no row are nullable
SELECT rename_team(-1, 'Core') AS renamed, remove_team(-1) AS removed
--> { renamed: string | null; removed: string | null }

--# when a SQL function's body has several statements
--# then the value takes the nullability of the last one
SELECT noted_member_count() AS members, noted_first_name(-1) AS name
--> { members: string; name: string | null }

--# when a function returns void
--# then the value is nullable, whatever its body selects
SELECT touch_teams() AS touched
--> { touched: void | null }

--# when a SQL function has a standard body
--# then BEGIN ATOMIC and RETURN are read like a quoted body
SELECT atomic_member_count() AS atomic, returned_member_count() AS returned
--> { atomic: string; returned: string }

--# when a function's body is PL/pgSQL
--# then the value is nullable
SELECT plpgsql_member_count() AS members
--> { members: string | null }
--~ members is never null: the PL/pgSQL body returns a count

--# when a SQL function calls a SQL function
--# then the value is non-null when the called function's value is
SELECT doubled_member_count() AS doubled
--> { doubled: string }

--# then a function that calls itself is nullable
SELECT count_down(2, 0) AS zero, count_down(2, NULL) AS missing
--> { zero: number | null; missing: number | null }
--~ zero is never null: count_down() ends with the 0 it is given

--# when a SQL function returns a row
--# then a row built from several columns is non-null
SELECT one_member() AS member, id_range() AS ids
--> { member: string; ids: string }

--# then a row value that is NULL is nullable
SELECT no_tag() AS tag
--> { tag: string | null }

--# then the fields in FROM take the nullability of the body's columns
SELECT m.id, m.first_name, m.last_name, r.low, r.high FROM one_member() AS m, id_range() AS r
--> { id: number; first_name: 'Ada'; last_name: string | null; low: number | null; high: number }

--# when a SQL function returns a not-null domain
--# then a body that finds no row still gives NULL
SELECT team_label(-1) AS label
--> { label: string | null }

--# when a stored generated column is computed by a SQL function
--# then it is nullable, since the function can change after the row is stored
SELECT letter, initial(name) AS current FROM badge
--> { letter: string | null; current: string }

--# when a SQL function has the name of a type
--# then a call with an untyped argument is a cast, so NULL stays NULL
SELECT mood(NULL) AS cast_null, mood('calm'::text) AS called
--> { cast_null: 'calm' | null; called: string }

--# when a view or a WITH query calls a SQL function
--# then its column takes the nullability of the function's value
WITH counted AS (SELECT member_count() AS members)
SELECT v.total, v.missing, c.members FROM member_total v, counted c
--> { total: string; missing: string | null; members: string }
