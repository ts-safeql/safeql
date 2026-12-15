--# setup
CREATE DOMAIN tag_kind AS text;

CREATE TABLE tag (
  id integer PRIMARY KEY,
  name text,
  label text GENERATED ALWAYS AS (COALESCE(name, 'none')) STORED
);

CREATE TABLE item_tag (
  item_id integer NOT NULL,
  tag_id integer NOT NULL
);

INSERT INTO tag VALUES (1, NULL), (2, 'sql');
INSERT INTO item_tag VALUES (10, 2), (11, 3);

CREATE VIEW newest_tag AS
SELECT NULL::integer AS id UNION ALL SELECT 1;

CREATE MATERIALIZED VIEW tag_name AS
SELECT id, name, name::tag_kind::text AS kind, label FROM tag;

CREATE MATERIALIZED VIEW tag_usage AS
SELECT t.name, count(it.item_id) AS uses, COALESCE(t.name, 'none') AS label
FROM tag t
LEFT JOIN item_tag it ON it.tag_id = t.id
GROUP BY t.id;

CREATE MATERIALIZED VIEW named_tag AS
SELECT id, name FROM tag WHERE name IS NOT NULL;

CREATE MATERIALIZED VIEW used_tag AS
SELECT name, uses FROM tag_usage;

CREATE MATERIALIZED VIEW item_tag_table AS
SELECT it.item_id, t.tableoid AS tag_table
FROM item_tag it
LEFT JOIN tag t ON t.id = it.tag_id;

CREATE MATERIALIZED VIEW kept_item_tag_table AS
SELECT t.tableoid AS tag_table
FROM (SELECT tag_id FROM item_tag WHERE tag_id IS NOT NULL) it
LEFT JOIN tag t ON t.id = it.tag_id;

CREATE MATERIALIZED VIEW saved_newest_tag AS
SELECT id FROM newest_tag;

CREATE OR REPLACE VIEW newest_tag AS
SELECT 2 AS id;

DELETE FROM tag WHERE name IS NULL;
DELETE FROM item_tag WHERE tag_id = 3;

ALTER TABLE tag ALTER COLUMN name SET NOT NULL;
ALTER DOMAIN tag_kind SET NOT NULL;
ALTER TABLE item_tag ADD FOREIGN KEY (tag_id) REFERENCES tag (id);

--# when a materialized view is read after its table gained a constraint
--# then name is nullable, as a saved row is older than the constraint
SELECT name FROM tag_name
--> { name: string | null }

--# then a key column is nullable too, as a key may be newer than a saved row
SELECT id FROM tag_name
--> { id: number | null }
--~ id is never null: the saved rows had a key, the catalog cannot show since when

--# then kind is nullable, as its domain refused NULL only after the refresh
SELECT kind FROM tag_name
--> { kind: string | null }

--# then a generated column is nullable, as its expression may have changed
SELECT label FROM tag_name
--> { label: string | null }
--~ label is never null: its expression is the one the saved rows were made with

--# when a materialized view joins by a foreign key added after the refresh
--# then a system column of the joined table is nullable
SELECT tag_table FROM item_tag_table
--> { tag_table: number | null }

--# then it stays nullable when the view keeps only rows that have a tag_id
SELECT tag_table FROM kept_item_tag_table
--> { tag_table: number | null }

--# when a materialized view column is proven by its own expression
--# then a count() and a COALESCE with a constant stay non-null strings
SELECT uses, label FROM tag_usage
--> { uses: string; label: string }

--# then a RIGHT JOIN to the materialized view still gives a nullable count
SELECT t.id, tu.uses
FROM tag_usage tu
RIGHT JOIN tag t ON t.name = tu.name
--> { id: number; uses: string | null }

--# when a materialized view filters its own rows
--# then a column its WHERE tests with IS NOT NULL is a non-null string
SELECT name FROM named_tag
--> { name: string }

--# when a materialized view reads another materialized view
--# then a count() column read through both stays a non-null string
SELECT uses FROM used_tag
--> { uses: string }

--# when a materialized view reads a view that was replaced after the refresh
--# then id is nullable, as the saved row came from the older definition
SELECT id FROM saved_newest_tag
--> { id: number | null }

--# then saved is nullable, though the query reads the view itself too
SELECT n.id AS newest, s.id AS saved
FROM newest_tag n
CROSS JOIN saved_newest_tag s
--> { newest: number; saved: number | null }
