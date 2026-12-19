--# setup
CREATE TABLE team (
  id integer PRIMARY KEY,
  name text NOT NULL
);

CREATE TABLE member (
  id integer PRIMARY KEY,
  first_name text NOT NULL,
  nickname text,
  team_id integer NOT NULL REFERENCES team (id)
);

CREATE FUNCTION member_label(p_id integer) RETURNS text
  LANGUAGE sql STABLE AS $$ SELECT nickname FROM member WHERE id = p_id $$;

CREATE FUNCTION member_label(p_nickname text) RETURNS integer
  LANGUAGE sql STABLE AS $$ SELECT id FROM member WHERE nickname = p_nickname $$;

CREATE FUNCTION oids_to_nothing(oid[]) RETURNS int8[]
  LANGUAGE sql IMMUTABLE AS 'SELECT NULL::int8[]';

CREATE CAST (oid[] AS int8[]) WITH FUNCTION oids_to_nothing(oid[]);

INSERT INTO team VALUES (1, 'Core');
INSERT INTO member VALUES (1, 'Ada', NULL, 1), (2, 'Alan', 'al', 1);

--# when a user cast replaces the conversion from oid[] to int8[]
--# then each overload of a user function keeps its result type
SELECT member_label(m.id) AS nickname, member_label(m.nickname) AS member_id FROM member m
--> { nickname: string | null; member_id: number | null }

--# then a not-null foreign key still keeps the left-joined row
SELECT m.first_name, t.name FROM member m LEFT JOIN team t ON t.id = m.team_id
--> { first_name: string; name: string }
