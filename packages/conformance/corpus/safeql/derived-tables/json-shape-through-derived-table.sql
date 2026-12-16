--# setup
CREATE TABLE team (
  id integer PRIMARY KEY,
  name text NOT NULL
);

CREATE TABLE member (
  id integer PRIMARY KEY,
  first_name text NOT NULL,
  nickname text,
  team_id integer REFERENCES team (id)
);

--# when JSON is built from a derived table
--# then jsonb_agg() from a left joined derived table is a nullable object array
SELECT t.name, d.people FROM team t LEFT JOIN (SELECT team_id, jsonb_agg(jsonb_build_object('id', id, 'name', first_name)) AS people FROM member GROUP BY team_id) AS d ON d.team_id = t.id
--> { name: string; people: { id: number; name: string }[] | null }

--# then jsonb_agg() of a row in a scalar subquery is a nullable object array
SELECT t.id, (SELECT jsonb_agg(d) FROM (SELECT m.id, m.nickname FROM member m WHERE m.team_id = t.id) AS d) AS members FROM team t
--> { id: number; members: { id: number; nickname: string | null }[] | null }
