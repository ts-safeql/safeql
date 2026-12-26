--# setup
CREATE TABLE member (
  id int PRIMARY KEY,
  name text NOT NULL,
  team_id int
);

INSERT INTO member VALUES
  (1, 'ann', 7),
  (2, 'ann', NULL),
  (3, 'bob', NULL);

--# when array_remove() takes the NULLs out of an array
--# then the elements cannot be NULL
SELECT
  array_remove(array_agg(m.team_id), NULL) AS teams,
  array_remove(array_agg(m.team_id), NULL::int) AS typed,
  pg_catalog.array_remove(array_agg(m.team_id), NULL) AS qualified
FROM member m
GROUP BY m.name
--> { teams: number[]; typed: number[]; qualified: number[] }

--# then the array itself can still be NULL
SELECT array_remove(array_agg(m.team_id), NULL) AS teams
FROM member m
WHERE m.id = 0
--> { teams: number[] | null }

--# then COALESCE() with an empty array gives an array of non-null elements
SELECT COALESCE(array_remove(array_agg(m.team_id), NULL), '{}') AS teams
FROM member m
--> { teams: number[] }

--# then the elements cannot be NULL inside JSON
SELECT
  to_jsonb(array_remove(array_agg(m.team_id), NULL)) AS list,
  jsonb_build_object('teams', array_remove(array_agg(m.team_id), NULL)) AS object
FROM member m
GROUP BY m.name
--> { list: number[]; object: { teams: number[] } }

--# when array_remove() removes a value that is not a constant NULL
--# then the elements are nullable
SELECT
  array_remove(array_agg(m.team_id), 1) AS without_one,
  array_remove(ARRAY[m.team_id, NULL], m.team_id) AS without_team,
  array_remove(array_agg(m.team_id), $1) AS without_given
FROM member m
GROUP BY m.team_id
--> { without_one: (number | null)[]; without_team: (number | null)[]; without_given: (number | null)[] }
