--# setup
CREATE TYPE seniority AS ENUM ('junior', 'mid', 'senior', 'principal');
CREATE DOMAIN work_email AS text CHECK (VALUE LIKE '%@%');

CREATE TABLE team (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE member (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  manager_id int REFERENCES member (id),
  team_id int REFERENCES team (id),
  full_name text NOT NULL,
  email work_email NOT NULL,
  title text,
  level seniority NOT NULL DEFAULT 'junior',
  salary numeric(12, 2),
  skills text[] NOT NULL DEFAULT '{}',
  started_on date NOT NULL,
  left_on date,
  remote boolean
);

CREATE TABLE item (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  code text NOT NULL UNIQUE
);

CREATE TABLE member_item (
  item_id int NOT NULL REFERENCES item (id),
  member_id int NOT NULL REFERENCES member (id),
  hours_per_week smallint NOT NULL,
  PRIMARY KEY (item_id, member_id)
);

--# when an object is built over a self join
--# then a CASE that returns NULL or an object is a nullable object
SELECT
  e.id,
  CASE WHEN m.id IS NULL THEN NULL ELSE jsonb_build_object('id', m.id, 'name', m.full_name) END AS manager
FROM member e
LEFT JOIN member m ON m.id = e.manager_id
--> { id: number; manager: { id: number; name: string } | null }

--# then row_to_json() of the LEFT JOIN side is a nullable object
SELECT e.id, row_to_json(m) AS manager
FROM member e
LEFT JOIN member m ON m.id = e.manager_id
--> { id: number; manager: { id: number; manager_id: number | null; team_id: number | null; full_name: string; email: string; title: string | null; level: 'junior' | 'mid' | 'senior' | 'principal'; salary: number | null; skills: string[]; started_on: string; left_on: string | null; remote: boolean | null } | null }

--# when an object is built in a LATERAL subquery
--# then count() is a number leaf and sum() a nullable leaf
SELECT e.id, info.j
FROM member e
CROSS JOIN LATERAL (
  SELECT jsonb_build_object('items', count(a.item_id), 'hours', sum(a.hours_per_week)) AS j
  FROM member_item a
  WHERE a.member_id = e.id
) info
--> { id: number; j: { items: number; hours: number | null } }

--# then an object from LEFT JOIN LATERAL is nullable
SELECT e.id, top.j
FROM member e
LEFT JOIN LATERAL (
  SELECT jsonb_build_object('item', p.code, 'hours', a.hours_per_week) AS j
  FROM member_item a
  JOIN item p ON p.id = a.item_id
  WHERE a.member_id = e.id
  ORDER BY a.hours_per_week DESC
  LIMIT 1
) top ON true
--> { id: number; j: { item: string; hours: number } | null }

--# when an object is built from grouped rows
--# then to_json() of a grouped row types avg() and max() fields as nullable
SELECT to_json(s) AS summary
FROM (
  SELECT e.team_id, count(*) AS headcount, avg(e.salary) AS mean_salary, max(e.left_on) AS last_exit
  FROM member e
  GROUP BY e.team_id
) s
--> { summary: { team_id: number | null; headcount: number; mean_salary: number | null; last_exit: string | null } }

--# then GROUPING SETS keys inside the object are nullable
SELECT json_build_object('level', e.level, 'team', e.team_id) AS bucket, count(*) AS n
FROM member e
GROUP BY GROUPING SETS ((e.level), (e.team_id))
--> { bucket: { level: 'junior' | 'mid' | 'senior' | 'principal' | null; team: number | null }; n: string }

--# when objects are collected with an ARRAY subquery
--# then the ARRAY subquery comes back as an array of objects
SELECT d.id, ARRAY(SELECT jsonb_build_object('id', e.id, 'email', e.email) FROM member e WHERE e.team_id = d.id) AS people
FROM team d
--> { id: number; people: { id: number; email: string }[] }
