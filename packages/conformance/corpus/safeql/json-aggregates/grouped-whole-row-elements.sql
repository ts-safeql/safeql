--# setup
CREATE TYPE seniority AS ENUM ('junior', 'mid', 'senior', 'principal');
CREATE DOMAIN work_email AS text CHECK (VALUE LIKE '%@%');

CREATE TABLE member (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  manager_id int,
  team_id int,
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

--# when json_agg() collects whole rows per group
--# then each group comes back as an array of row objects
SELECT e.level, json_agg(e ORDER BY e.id) AS people
FROM member e
GROUP BY e.level
--> { level: 'junior' | 'mid' | 'senior' | 'principal'; people: { id: number; manager_id: number | null; team_id: number | null; full_name: string; email: string; title: string | null; level: 'junior' | 'mid' | 'senior' | 'principal'; salary: number | null; skills: string[]; started_on: string; left_on: string | null; remote: boolean | null }[] }
