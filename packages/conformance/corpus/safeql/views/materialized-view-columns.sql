--# setup
CREATE TABLE tag (
  id integer PRIMARY KEY,
  name text
);

INSERT INTO tag VALUES (1, NULL), (2, 'sql');

CREATE MATERIALIZED VIEW tag_name AS
SELECT id, name FROM tag;

DELETE FROM tag WHERE name IS NULL;

ALTER TABLE tag ALTER COLUMN name SET NOT NULL;

--# when a materialized view is read after its table gained a constraint
--# then name is nullable, as a saved row is older than the constraint
SELECT name FROM tag_name
--> { name: string | null }
