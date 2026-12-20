--# setup
CREATE TABLE team (
  id integer PRIMARY KEY,
  name text NOT NULL,
  motto text,
  slogan text
);

CREATE TYPE team_start AS (id integer, name text);

CREATE TABLE visit (
  noted_at timestamp,
  seen_at timestamp NOT NULL,
  seen_time time
);

CREATE TABLE ticket (
  id integer GENERATED ALWAYS AS IDENTITY,
  seat integer
);

--# when one parameter fills a NOT NULL and a nullable column
--# then motto returns as non-null, since the parameter can't be NULL
INSERT INTO team (id, name, motto) VALUES ($1, $2, $2) RETURNING name, motto
--> { name: string; motto: string }

--# then a multi-row INSERT returns motto as non-null
INSERT INTO team (id, name, motto) VALUES ($1, $2, $2), ($1 + 1, $3, $2) RETURNING motto
--> { motto: string }

--# then UPDATE returns motto as non-null too
UPDATE team SET name = $1, motto = $1 WHERE id = $2 RETURNING name, motto
--> { name: string; motto: string }

--# when a row expanded with .* fills the columns before the parameter
--# then the parameter fills motto and slogan, so both are nullable
INSERT INTO team VALUES ((ROW($1, 'core')::team_start).*, $2, $2) RETURNING motto, slogan
--> { motto: string | null; slogan: string | null }

--# then a row-value UPDATE leaves slogan nullable too
UPDATE team SET (id, name, motto) = ROW((ROW($1, 'core')::team_start).*, $2), slogan = $2 WHERE id = $1 RETURNING motto, slogan
--> { motto: string | null; slogan: string | null }

--# then a row-value UPDATE from s.* leaves slogan nullable too
UPDATE team SET (id, name, motto) = ROW(s.*, $1), slogan = $1 FROM (SELECT id, name FROM team) AS s WHERE team.id = s.id RETURNING slogan
--> { slogan: string | null }

--# when a cast gives the parameter a type other than the column's
--# then seen_time is nullable, since the time of an infinite timestamp is NULL
INSERT INTO visit VALUES ($1::timestamp, $1, $1) RETURNING seen_time
--> { seen_time: string | null }

--# when the parameter also fills an identity column under OVERRIDING USER VALUE
--# then seat is nullable, since PostgreSQL ignores the identity value
INSERT INTO ticket (id, seat) OVERRIDING USER VALUE VALUES ($1, $1) RETURNING seat
--> { seat: number | null }

--# when one parameter fills two nullable columns
--# then both columns return as nullable
INSERT INTO team (id, name, motto) VALUES ($1, 'core', $2) RETURNING motto, upper(motto) AS loud
--> { motto: string | null; loud: string | null }

--# when a subquery and its column are named like a parameter
--# then the parameter is still nullable
SELECT $1::int AS value FROM (SELECT 1 AS "$1") AS "$"
--> { value: number | null }
