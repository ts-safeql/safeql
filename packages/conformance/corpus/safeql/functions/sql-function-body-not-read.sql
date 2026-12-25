--# setup
CREATE TABLE member (
  id integer PRIMARY KEY,
  first_name text NOT NULL
);

CREATE FUNCTION plpgsql_members()
RETURNS SETOF member
LANGUAGE plpgsql STABLE AS $$ BEGIN RETURN QUERY SELECT * FROM member; END $$;

CREATE FUNCTION one_member(p_id integer)
RETURNS member
LANGUAGE sql STABLE AS $$ SELECT * FROM member WHERE id = p_id $$;

CREATE FUNCTION members_from(p_id integer)
RETURNS SETOF member
LANGUAGE sql STABLE AS $$
  SELECT * FROM member WHERE id = p_id
  UNION ALL
  SELECT * FROM members_from(p_id + 1) WHERE p_id < 2
$$;

CREATE FUNCTION member_greetings(p_greeting text)
RETURNS TABLE (first_name text, greeting text)
LANGUAGE sql STABLE
BEGIN ATOMIC
  SELECT member_greetings.first_name, p_greeting FROM member member_greetings;
END;

CREATE FUNCTION atomic_members()
RETURNS SETOF member
LANGUAGE sql STABLE
BEGIN ATOMIC
  SELECT * FROM member;
END;

CREATE FUNCTION member_total()
RETURNS bigint
LANGUAGE sql STABLE AS $$ SELECT count(*) FROM member $$;

CREATE VIEW total AS SELECT member_total() AS members;

CREATE OR REPLACE FUNCTION member_total()
RETURNS bigint
LANGUAGE sql STABLE AS $$ SELECT CASE WHEN count(*) > 0 THEN max(members) ELSE 0 END FROM total $$;

SET check_function_bodies = off;

CREATE FUNCTION gone_members()
RETURNS SETOF member
LANGUAGE sql STABLE AS $$ SELECT * FROM gone $$;

CREATE FUNCTION lower_ids(p_id integer)
RETURNS SETOF integer[]
LANGUAGE sql AS $$
  SELECT (SELECT ids FROM higher_ids(p_id - 1) AS h(ids))::integer[] WHERE p_id > 0
  UNION ALL SELECT '{1}' WHERE p_id > 0
$$;

CREATE FUNCTION higher_ids(p_id integer)
RETURNS SETOF integer[]
LANGUAGE sql AS $$
  SELECT (SELECT ids FROM lower_ids(p_id - 1) AS l(ids))::integer[] WHERE p_id > 0
  UNION ALL SELECT '{1}' WHERE p_id > 0
$$;

RESET check_function_bodies;

INSERT INTO member VALUES (1, 'Ada'), (2, 'Alan');

--# when a function's body is PL/pgSQL
--# then the table's not-null columns are nullable
SELECT * FROM plpgsql_members()
--> { id: number | null; first_name: string | null }
--~ id is never null: plpgsql_members() returns member rows, where the column is not null
--~ first_name is never null: plpgsql_members() returns member rows, where the column is not null

--# when a SQL function returns one row
--# then a call that finds no row gives nullable columns
SELECT m.id AS member_id, o.first_name AS next_name
FROM member m
CROSS JOIN LATERAL one_member(m.id + 1) AS o
--> { member_id: number; next_name: string | null }

--# when a SQL function calls itself
--# then the columns are nullable
SELECT * FROM members_from(1)
--> { id: number | null; first_name: string | null }
--~ id is never null: members_from() returns member rows, where the column is not null
--~ first_name is never null: members_from() returns member rows, where the column is not null

--# when a SQL function's body reads a table that doesn't exist
--# then the columns are nullable
SELECT * FROM gone_members()
--> { id: number | null; first_name: string | null }
--~ runtime error: relation "gone" does not exist (42P01)

--# when a BEGIN ATOMIC body aliases a table with the function's own name
--# then the columns are nullable, since arguments print like the alias's columns
SELECT * FROM member_greetings('hi')
--> { first_name: string | null; greeting: string | null }
--~ first_name is never null: the body reads member's not-null first_name
--~ greeting is never null: the body returns the argument 'hi'

--# then another BEGIN ATOMIC function in the statement is still read
SELECT g.greeting, a.first_name FROM member_greetings('hi') AS g, atomic_members() AS a
--> { greeting: string | null; first_name: string }
--~ greeting is never null: the body returns the argument 'hi'

--# when a view calls a SQL function that reads the view
--# then the view's column is nullable
SELECT members FROM total
--> { members: string | null }
--~ runtime error: stack depth limit exceeded (54001)

--# when two SQL functions read each other
--# then their columns are nullable
SELECT l.ids AS lower, h.ids AS higher FROM lower_ids(1) AS l(ids), higher_ids(1) AS h(ids)
--> { lower: number[] | null; higher: number[] | null }
