--# setup
CREATE TABLE member (
  id integer PRIMARY KEY,
  first_name text NOT NULL,
  last_name text
);

CREATE FUNCTION greeting_for(p_greeting text)
RETURNS TABLE (id integer, greeting text)
LANGUAGE sql STABLE AS $$ SELECT id, p_greeting FROM member $$;

CREATE FUNCTION greeting_by_number(text)
RETURNS TABLE (id integer, greeting text)
LANGUAGE sql STABLE AS $$ SELECT id, $1 FROM member $$;

CREATE FUNCTION atomic_greeting(p_greeting text)
RETURNS TABLE (id integer, greeting text)
LANGUAGE sql STABLE
BEGIN ATOMIC
  SELECT id, p_greeting FROM member;
END;

CREATE FUNCTION first_names(first_name text)
RETURNS SETOF text
LANGUAGE sql STABLE AS $$ SELECT first_name FROM member $$;

CREATE FUNCTION atomic_first_names(first_name text)
RETURNS SETOF text
LANGUAGE sql STABLE
BEGIN ATOMIC
  SELECT first_name FROM member;
END;

CREATE FUNCTION greeting_or_default(p_greeting text DEFAULT 'hello', p_suffix text DEFAULT NULL)
RETURNS TABLE (greeting text, suffix text)
LANGUAGE sql STABLE AS $$ SELECT p_greeting, p_suffix FROM member $$;

CREATE FUNCTION tagged(VARIADIC p_tags text[])
RETURNS TABLE (id integer, tags text[])
LANGUAGE sql STABLE AS $$ SELECT id, p_tags FROM member $$;

CREATE FUNCTION paired(anyelement)
RETURNS TABLE (id integer, value anyelement)
LANGUAGE sql STABLE AS $$ SELECT id, $1 FROM member $$;

CREATE FUNCTION shouted(p_text text)
RETURNS TABLE (id integer, loud text)
LANGUAGE sql STABLE STRICT AS $$ SELECT id, upper(p_text) FROM member $$;

CREATE FUNCTION name_by_id(p_id integer)
RETURNS TABLE (name text)
LANGUAGE sql STABLE AS $$ SELECT first_name FROM member WHERE id = p_id $$;

CREATE FUNCTION name_by_id(p_id bigint)
RETURNS TABLE (name text)
LANGUAGE sql STABLE AS $$ SELECT last_name FROM member WHERE id = p_id $$;

CREATE FUNCTION name_by_big_id(p_id bigint)
RETURNS TABLE (name text)
LANGUAGE sql STABLE AS $$ SELECT name FROM name_by_id(p_id) $$;

CREATE FUNCTION big_member_ids()
RETURNS TABLE (id bigint)
LANGUAGE sql STABLE AS $$ SELECT id FROM member $$;

INSERT INTO member VALUES (1, 'Ada', NULL), (2, 'Alan', 'Turing');

--# when a SQL function's body returns an argument by name
--# then a non-null argument gives a non-null column
SELECT * FROM greeting_for('hi')
--> { id: number; greeting: 'hi' }

--# then a NULL argument gives a nullable column
SELECT * FROM greeting_for(NULL)
--> { id: number; greeting: string | null }

--# then a lateral argument keeps the nullability of the column it passes
SELECT m.id, a.greeting AS first, b.greeting AS last
FROM member m
CROSS JOIN LATERAL greeting_for(m.first_name) AS a
CROSS JOIN LATERAL greeting_for(m.last_name) AS b
--> { id: number; first: string; last: string | null }

--# then a BEGIN ATOMIC body reads the argument too
SELECT greeting FROM atomic_greeting('hi')
--> { greeting: 'hi' }

--# when a SQL function's body returns an argument as $1
--# then a non-null argument gives a non-null column
SELECT * FROM greeting_by_number('hi')
--> { id: number; greeting: string }

--# when a column and an argument have the same name
--# then the column wins over a NULL argument
SELECT * FROM first_names(NULL)
--> { first_names: string }

--# then the column wins in a BEGIN ATOMIC body too
SELECT * FROM atomic_first_names(NULL)
--> { atomic_first_names: string }

--# when a call leaves out arguments that have defaults
--# then each column takes the nullability of its default
SELECT * FROM greeting_or_default()
--> { greeting: 'hello'; suffix: string | null }

--# then a named argument replaces its default
SELECT * FROM greeting_or_default(p_suffix => '!')
--> { greeting: 'hello'; suffix: '!' }

--# when an argument is passed on to an overloaded function
--# then the overload is chosen by the parameter's declared type
SELECT * FROM name_by_big_id(1)
--> { name: string | null }

--# then a column of another function passes its declared type
SELECT n.name FROM big_member_ids() AS b CROSS JOIN LATERAL name_by_id(b.id) AS n
--> { name: string | null }

--# when a VARIADIC function is called
--# then listed arguments always give an array, and VARIADIC NULL gives NULL
SELECT a.tags AS listed, b.tags AS passed FROM tagged('a', 'b') AS a, tagged(VARIADIC NULL::text[]) AS b
--> { listed: string[]; passed: string[] | null }

--# when a polymorphic function is called
--# then the column takes the type and nullability of the argument
SELECT p.value AS number, q.value AS text FROM paired(1) AS p, paired(NULL::text) AS q
--> { number: number; text: string | null }

--# when a STRICT function is called with a nullable argument
--# then the argument is non-null inside the body
SELECT m.id, s.loud FROM member m CROSS JOIN LATERAL shouted(m.last_name) AS s
--> { id: number; loud: string }
