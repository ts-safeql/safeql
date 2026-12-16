--# setup

CREATE TABLE member (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  skills text[] NOT NULL DEFAULT '{}'
);

--# when unnest() rows are aggregated with jsonb_agg()
--# then jsonb_agg() of the unnested text gives a non-null text array
SELECT e.id, jsonb_agg(s.skill ORDER BY s.skill) AS skills
FROM member e
CROSS JOIN LATERAL unnest(e.skills) AS s(skill)
GROUP BY e.id
--> { id: number; skills: string[] }
