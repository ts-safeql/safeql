--# setup
CREATE TABLE route (
  id integer PRIMARY KEY,
  way path NOT NULL
);

CREATE DOMAIN detour AS path;

INSERT INTO route VALUES (1, '[(0,0),(1,1)]'), (2, '((0,0),(1,1),(1,0))');

--# when two paths are added with +
--# then the sum is nullable, since a closed path on either side gives NULL
SELECT
  '((0,0),(1,1),(1,0))'::path + '[(2,2)]'::path AS closed_left,
  '[(0,0),(1,1)]'::path + '((2,2),(3,3),(3,2))'::path AS closed_right
--> { closed_left: string | null; closed_right: string | null }

--# then a path column that can be closed gives a nullable sum
SELECT id, way + '[(5,5)]'::path AS extended FROM route
--> { id: number; extended: string | null }

--# then two paths of a domain over path give a nullable sum too
SELECT id, way::detour + way::detour AS doubled FROM route
--> { id: number; doubled: string | null }

--# then a computed path gives a nullable sum too
SELECT id, coalesce(way, way) + '[(5,5)]'::path AS extended FROM route
--> { id: number; extended: string | null }

--# when + has one untyped literal and no path
--# then the number is non-null
SELECT + '5' AS five
--> { five: number }

--# when a point is added to a path
--# then the moved path is non-null
SELECT id, way + point(1, 1) AS moved FROM route
--> { id: number; moved: string }
