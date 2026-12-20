--# setup
CREATE TABLE member (
  id integer PRIMARY KEY,
  level integer,
  label text NOT NULL
);

CREATE TABLE note (
  level text NOT NULL
);

CREATE FUNCTION level_name(integer) RETURNS text LANGUAGE sql CALLED ON NULL INPUT
AS $$ SELECT coalesce($1::bigint::text, 'none') $$;

CREATE CAST (integer AS text) WITH FUNCTION level_name(integer) AS IMPLICIT;

INSERT INTO member VALUES (-1, NULL, 'none'), (-2, 3, '3');
INSERT INTO note VALUES ('none'), ('3');

--# when an implicit user cast turns a NULL integer into text
--# then a computed integer compared with text in ON stays nullable
WITH leveled AS (SELECT level + 0 AS level FROM member)
SELECT leveled.level FROM leveled JOIN note ON leveled.level = note.level
--> { level: number | null }

--# then a computed integer compared with text in WHERE stays nullable
SELECT leveled.level FROM (SELECT level + 0 AS level, label FROM member) leveled
WHERE leveled.level = leveled.label
--> { level: number | null }
