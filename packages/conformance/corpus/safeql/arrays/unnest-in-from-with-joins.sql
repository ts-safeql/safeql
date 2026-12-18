--# setup

CREATE TABLE member (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  manager_id int REFERENCES member (id),
  full_name text NOT NULL,
  skills text[] NOT NULL DEFAULT '{}'
);

CREATE TABLE item (
  code text NOT NULL,
  due date
);

--# when unnest() in FROM is joined
--# then a LEFT JOIN LATERAL makes the unnested skill nullable
SELECT e.id, s.skill
FROM member e
LEFT JOIN LATERAL unnest(e.skills) AS s(skill) ON true
--> { id: number; skill: string | null }

--# then the table left joined to unnest() has nullable columns
SELECT p.code, p.due
FROM unnest(ARRAY['A-1', 'B-2']) AS wanted(code)
LEFT JOIN item p ON p.code = wanted.code
--> { code: string | null; due: Date | null }

--# then only the left joined manager name is nullable
SELECT e.full_name, m.full_name AS manager
FROM unnest(ARRAY[1, 2, 3]) AS ids(id)
JOIN member e ON e.id = ids.id
LEFT JOIN member m ON m.id = e.manager_id
--> { full_name: string; manager: string | null }
