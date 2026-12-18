--# setup
CREATE TABLE team (
  id integer PRIMARY KEY,
  name text NOT NULL
);

CREATE TABLE member (
  id integer PRIMARY KEY,
  first_name text NOT NULL,
  team_id integer NOT NULL REFERENCES team (id),
  active boolean NOT NULL,
  flags integer NOT NULL
);

--# when aggregates are leaves of a built object
--# then aggregates beside a GROUP BY key are non-null leaves
SELECT team_id, json_build_object('team', team_id, 'members', count(*), 'best', max(flags), 'names', json_agg(first_name)) AS summary FROM member GROUP BY team_id
--> { team_id: number; summary: { team: number; members: number; best: number; names: string[] } }

--# then max() and jsonb_agg() without GROUP BY are nullable leaves
SELECT jsonb_build_object('members', count(*), 'best', max(flags), 'names', jsonb_agg(first_name)) AS summary FROM member
--> { summary: { members: number; best: number | null; names: string[] | null } }

--# then a FILTER count and bit_or() over an inner join are non-null leaves
SELECT jsonb_build_object('team', t.name, 'active', count(*) FILTER (WHERE m.active), 'flags', bit_or(m.flags)) AS summary FROM team t JOIN member m ON m.team_id = t.id GROUP BY t.name
--> { summary: { team: string; active: number; flags: number } }

--# then max() over a LEFT JOIN group is a nullable leaf
SELECT t.id, jsonb_build_object('team', t.name, 'members', count(m.id), 'best', max(m.flags)) AS summary FROM team t LEFT JOIN member m ON m.team_id = t.id GROUP BY t.id, t.name
--> { id: number; summary: { team: string; members: number; best: number | null } }

--# then array_agg() over a LEFT JOIN group is an array of nullable elements
SELECT t.id, jsonb_build_object('flags', array_agg(m.flags)) AS summary FROM team t LEFT JOIN member m ON m.team_id = t.id GROUP BY t.id
--> { id: number; summary: { flags: (number | null)[] } }
