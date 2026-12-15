--# setup

CREATE TABLE team (
  id integer PRIMARY KEY
);

CREATE TABLE member (
  id integer PRIMARY KEY,
  team_id integer NOT NULL REFERENCES team(id),
  is_active boolean NOT NULL,
  nickname text,
  is_admin boolean
);

--# when an AND starts with an IS NOT NULL test
--# then an AND guarded by a NOT NULL column of a left joined table is non-null
SELECT (m.team_id IS NOT NULL AND m.is_active) AS ok, (m.is_active AND m.id IS NOT NULL) AS flipped FROM team t LEFT JOIN member m ON m.team_id = t.id
--> { ok: boolean; flipped: boolean }

--# then an AND guarded by the column it uses is non-null
SELECT (m.nickname IS NOT NULL AND m.nickname <> '') AS named FROM member m
--> { named: boolean }

--# then an AND guarded by another nullable column stays nullable
SELECT (m.nickname IS NOT NULL AND m.is_admin) AS admin FROM member m
--> { admin: boolean | null }

--# then an AND guarded by a column of another left joined table stays nullable
SELECT (t.id IS NOT NULL AND m.is_active) AS ok FROM team t LEFT JOIN member m ON m.team_id = t.id
--> { ok: boolean | null }

--# then a null test inside an OR narrows nothing, so the result can be null
SELECT (m.team_id IS NOT NULL OR m.is_active) AS ok FROM team t LEFT JOIN member m ON m.team_id = t.id
--> { ok: boolean | null }
