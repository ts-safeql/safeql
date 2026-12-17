--# setup
CREATE EXTENSION cube;
CREATE EXTENSION citext;

CREATE TABLE team (
  team_id integer PRIMARY KEY,
  name text NOT NULL
);

CREATE TABLE member (
  id bigint PRIMARY KEY,
  team_id integer NOT NULL REFERENCES team (team_id)
);

CREATE DOMAIN tag AS text;
CREATE FUNCTION never_same(tag, tag) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$ SELECT false $$;
CREATE OPERATOR = (LEFTARG = tag, RIGHTARG = tag, FUNCTION = never_same);

CREATE TABLE label (code tag PRIMARY KEY, title text NOT NULL);
CREATE TABLE note (code tag NOT NULL REFERENCES label (code));

INSERT INTO team VALUES (1, 'core');
INSERT INTO member VALUES (1, 1);
INSERT INTO label VALUES ('a', 'A');
INSERT INTO note VALUES ('a');

--# when an extension adds its own = and a LEFT JOIN follows a not-null foreign key
--# then the joined name is non-null with ON
SELECT t.name FROM member m LEFT JOIN team t ON t.team_id = m.team_id
--> { name: string }

--# then the joined name is non-null with USING
SELECT name FROM member LEFT JOIN team USING (team_id)
--> { name: string }

--# then = over rows of non-null fields is non-null
SELECT (id, team_id) = (1, 2) AS same FROM member
--> { same: boolean }

--# when the keys are compared with a user's own =
--# then the joined title is nullable with ON
SELECT l.title FROM note n LEFT JOIN label l ON l.code = n.code
--> { title: string | null }

--# then the joined title is nullable with USING
SELECT title FROM note LEFT JOIN label USING (code)
--> { title: string | null }
