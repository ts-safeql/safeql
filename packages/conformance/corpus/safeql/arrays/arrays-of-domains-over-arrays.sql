--# setup
CREATE DOMAIN labels AS text[];

CREATE TABLE item (
  id int PRIMARY KEY,
  labels labels NOT NULL,
  old_labels labels,
  versions labels[] NOT NULL
);

INSERT INTO item VALUES (1, '{a,b}', NULL, '{"{a,b}"}'), (2, '{c,d}', '{e}', '{"{c}","{d,e}"}');

--# when a column has a domain over an array
--# then the column is an array, and an array of the domain holds strings
SELECT labels, versions FROM item
--> { labels: string[]; versions: string[] }

--# when a query builds an array of a domain over an array
--# then ARRAY() and ARRAY[] have one level, whose elements are strings
SELECT ARRAY(SELECT i.labels FROM item i) AS every, ARRAY[labels] AS one, ARRAY[[labels], [labels]] AS grid FROM item
--> { every: string[]; one: string[]; grid: string[][] }

--# then a NULL value is a null element
SELECT ARRAY(SELECT i.old_labels FROM item i) AS every, ARRAY[old_labels] AS one FROM item
--> { every: (string | null)[]; one: (string | null)[] }

--# then a cast to text[] keeps the one level
SELECT ARRAY[labels]::text[] AS casted FROM item
--> { casted: string[] }

--# when PostgreSQL turns the domain back into its array type
--# then array_agg() gives a two-dimensional array, and max() a flat one
SELECT array_agg(labels) AS every, max(labels) AS last FROM item WHERE cardinality(labels) > 0 GROUP BY id
--> { every: string[][]; last: string[] }

--# then ARRAY[] of a CASE without ELSE is two-dimensional
SELECT labels, ARRAY[CASE WHEN id > 0 THEN labels END] AS one FROM item
--> { labels: string[]; one: string[][] }

--# then a subscript gives back an array
SELECT versions[1] AS first_version FROM item
--> { first_version: string[] | null }

--# when the array is turned into JSON
--# then each element is a JSON array
SELECT to_jsonb(ARRAY[labels]) AS built, to_jsonb(versions) AS versions FROM item
--> { built: string[][]; versions: string[][] }
