--# setup
CREATE SCHEMA "a.b";
CREATE SCHEMA a;

CREATE TABLE "a.b".c (
  id integer NOT NULL
);

CREATE TABLE a."b.c" (
  note text NOT NULL
);

INSERT INTO "a.b".c VALUES (1);
INSERT INTO a."b.c" VALUES ('x');

--# when a schema name with a dot and a table name with a dot spell the same path
--# then an expression over each table's column is non-null
SELECT c.id + 1 AS next, bc.note || '!' AS loud FROM "a.b".c AS c CROSS JOIN a."b.c" AS bc
--> { next: number; loud: string }
