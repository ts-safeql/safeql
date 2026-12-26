--# options {"overrides":{"types":{"member_id":"MemberId"}}}

--# setup
CREATE DOMAIN member_id AS int;

CREATE TABLE member (
  id member_id PRIMARY KEY,
  name text NOT NULL,
  inviter_id member_id
);

INSERT INTO member VALUES (1, 'Ann', NULL), (2, 'Bob', 1);

CREATE FUNCTION list_members() RETURNS TABLE (id member_id, name text) LANGUAGE plpgsql AS $$
BEGIN
  RETURN QUERY SELECT m.inviter_id, m.name FROM member m;
END $$;

CREATE FUNCTION list_members_sql() RETURNS TABLE (id member_id, name text) LANGUAGE sql AS $$
  SELECT m.id, m.name FROM member m
$$;

CREATE FUNCTION list_ids() RETURNS SETOF member_id LANGUAGE plpgsql AS $$
BEGIN
  RETURN QUERY SELECT m.inviter_id FROM member m;
END $$;

CREATE FUNCTION find_pair(OUT first_id member_id, OUT second_id member_id) LANGUAGE plpgsql AS $$
BEGIN
  SELECT min(m.inviter_id) INTO first_id FROM member m WHERE m.name = 'Ann';
END $$;

CREATE FUNCTION list_rows() RETURNS SETOF member LANGUAGE plpgsql AS $$
BEGIN
  RETURN QUERY SELECT * FROM member;
  RETURN QUERY SELECT NULL::member_id, NULL::text, NULL::member_id;
END $$;

CREATE FUNCTION list_records() RETURNS SETOF record LANGUAGE plpgsql AS $$
BEGIN
  RETURN QUERY SELECT m.inviter_id FROM member m;
END $$;

--# when a function in FROM returns a column of a domain with an override
--# then a PL/pgSQL function's column uses the override
SELECT x.id FROM list_members() x
--> { id: MemberId | null }

--# then a SQL function's column uses the override
SELECT x.id FROM list_members_sql() x
--> { id: MemberId }

--# then a star uses the override
SELECT * FROM list_members_sql()
--> { id: MemberId; name: string }

--# then a function returning a set of the domain uses the override
SELECT x FROM list_ids() x
--> { x: MemberId | null }

--# then OUT parameters use the override
SELECT * FROM find_pair()
--> { first_id: MemberId | null; second_id: MemberId | null }

--# then a column definition list uses the override
SELECT x.id FROM list_records() AS x(id member_id)
--> { id: MemberId | null }

--# then the override stays through a subquery and an outer join
SELECT s.id FROM member m LEFT JOIN (SELECT * FROM list_members_sql()) s ON s.id = m.inviter_id
--> { id: MemberId | null }

--# then a column of XMLTABLE() uses the override
SELECT x.id
FROM XMLTABLE('/rows/row' PASSING ('<rows><row id="1"/><row/></rows>'::xml)
  COLUMNS id member_id PATH '@id') x
--> { id: MemberId | null }

--# when a function in FROM returns whole rows of a table
--# then a column of the row uses the override
SELECT x.inviter_id FROM list_rows() x
--> { inviter_id: MemberId | null }

--# then a star over a subquery uses the override
SELECT s.* FROM (SELECT * FROM list_rows()) s
--> { id: MemberId | null; name: string | null; inviter_id: MemberId | null }

--# when an operator or a cast turns the value into its base type
--# then the column keeps the base type
SELECT x.id + 1 AS next_id, x.id::int AS plain_id FROM list_members_sql() x
--> { next_id: number; plain_id: number }

--# then NULLIF with a field of a function's result keeps the base type
SELECT nullif(m.inviter_id, (find_pair()).second_id) AS other_id FROM member m
--> { other_id: number | null }
