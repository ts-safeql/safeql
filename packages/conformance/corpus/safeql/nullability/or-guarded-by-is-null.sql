--# setup

CREATE TABLE team (
  id integer PRIMARY KEY
);

CREATE TABLE member (
  id integer PRIMARY KEY,
  team_id integer NOT NULL REFERENCES team(id),
  is_active boolean NOT NULL,
  joined_at timestamptz,
  left_at timestamptz,
  is_admin boolean
);

--# when an OR holds an IS NULL test
--# then an OR guarded by the column it uses is non-null
SELECT (m.left_at IS NULL OR m.left_at > now()) AS present, (m.left_at > now() OR m.left_at IS NULL) AS flipped FROM member m
--> { present: boolean; flipped: boolean }

--# then an OR inside a guarded AND is non-null, when each column has a guard
SELECT (m.joined_at IS NOT NULL AND (m.left_at IS NULL OR m.left_at >= m.joined_at)) AS valid FROM member m
--> { valid: boolean }

--# then an OR guarded by a left joined table's column is non-null
SELECT (m.id IS NULL OR m.is_active) AS ok FROM team t LEFT JOIN member m ON m.team_id = t.id
--> { ok: boolean }

--# then an OR guarded by another nullable column stays nullable
SELECT (m.left_at IS NULL OR m.is_admin) AS admin FROM member m
--> { admin: boolean | null }

--# then an IS NULL test inside an AND guards nothing
SELECT (m.left_at IS NULL AND m.is_admin) AS admin FROM member m
--> { admin: boolean | null }

--# then an IS NULL test in one part of a nested AND guards nothing
SELECT ((m.left_at IS NULL AND m.is_active) OR m.left_at > now()) AS present FROM member m
--> { present: boolean | null }
