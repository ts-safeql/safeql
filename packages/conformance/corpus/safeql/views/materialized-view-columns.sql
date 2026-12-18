--# setup
CREATE TABLE tag (
  id integer PRIMARY KEY,
  name text NOT NULL,
  label text,
  slug text NOT NULL GENERATED ALWAYS AS (lower(name)) STORED
);

CREATE TABLE item_tag (
  item_id integer NOT NULL,
  tag_id integer NOT NULL REFERENCES tag (id)
);

INSERT INTO tag VALUES (1, 'sql', 'database'), (2, 'go', NULL);
INSERT INTO item_tag VALUES (10, 1);

CREATE VIEW tag_name AS
SELECT id, name FROM tag;

CREATE MATERIALIZED VIEW saved_tag AS
SELECT id, name, label, slug FROM tag;

CREATE MATERIALIZED VIEW labelled_tag AS
SELECT id, label FROM tag WHERE label IS NOT NULL;

CREATE MATERIALIZED VIEW tag_usage AS
SELECT t.id, t.name, count(it.item_id) AS uses, COALESCE(t.label, 'none') AS label
FROM tag t
LEFT JOIN item_tag it ON it.tag_id = t.id
GROUP BY t.id;

CREATE MATERIALIZED VIEW used_tag AS
SELECT name, uses FROM tag_usage;

CREATE MATERIALIZED VIEW saved_tag_name AS
SELECT id, name FROM tag_name;

CREATE MATERIALIZED VIEW tag_of_item AS
SELECT it.item_id, t.name
FROM tag t
LEFT JOIN item_tag it ON it.tag_id = t.id;

CREATE VIEW current_tag AS
SELECT id, name FROM tag;

CREATE MATERIALIZED VIEW last_tag AS
SELECT id, name FROM current_tag;

CREATE OR REPLACE VIEW current_tag AS
SELECT id, name FROM last_tag;

--# when a materialized view reads a table's columns
--# then each column keeps the nullability of the table's column
SELECT id, name, slug, label FROM saved_tag
--> { id: number; name: string; slug: string; label: string | null }

--# then a column its WHERE tests with IS NOT NULL is a non-null string
SELECT label FROM labelled_tag
--> { label: string }

--# then a column its LEFT JOIN can miss is nullable
SELECT item_id, name FROM tag_of_item
--> { item_id: number | null; name: string }

--# when a materialized view computes a column
--# then a count() and a COALESCE with a constant are non-null strings
SELECT uses, label FROM tag_usage
--> { uses: string; label: string }

--# then a RIGHT JOIN to the materialized view gives a nullable count
SELECT t.id, tu.uses
FROM tag_usage tu
RIGHT JOIN tag t ON t.id = tu.id
--> { id: number; uses: string | null }

--# when a materialized view reads another view
--# then columns read through a materialized view stay non-null
SELECT name, uses FROM used_tag
--> { name: string; uses: string }

--# then columns read through a plain view stay non-null
SELECT id, name FROM saved_tag_name
--> { id: number; name: string }

--# when a view is replaced to read the materialized view that reads it
--# then its columns are nullable, as no table proves them
SELECT c.name AS current_name, l.name AS last_name
FROM current_tag c
JOIN last_tag l ON l.id = c.id
--> { current_name: string | null; last_name: string | null }
--~ current_name is never null: the saved rows were read from a NOT NULL column
--~ last_name is never null: the saved rows were read from a NOT NULL column
