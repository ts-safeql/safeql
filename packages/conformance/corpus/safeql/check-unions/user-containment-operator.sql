--# options {"checkUnions":true}

--# setup
CREATE FUNCTION any_label(a text[], b text[]) RETURNS boolean
  LANGUAGE sql IMMUTABLE AS $$ SELECT true $$;
CREATE OPERATOR <@ (LEFTARG = text[], RIGHTARG = text[], FUNCTION = any_label);

CREATE TABLE board (
  id integer PRIMARY KEY,
  labels text[] NOT NULL CHECK (labels <@ ARRAY['bug', 'idea'])
);

INSERT INTO board VALUES (1, '{chore}');

--# when a user <@ for text arrays shadows the built-in
--# then a CHECK that uses it leaves the elements as strings
SELECT labels FROM board
--> { labels: string[] }
