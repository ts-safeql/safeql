--# setup
CREATE TABLE member (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  team_id int NOT NULL,
  name text,
  phone text
);

INSERT INTO member (team_id, name, phone) VALUES (1, 'Ada', NULL);

--# when a _strict or _unique JSON aggregate runs once per group
--# then it is non-null, even when every value of the group is NULL
SELECT
  c.team_id,
  jsonb_agg_strict(c.phone) AS phones,
  json_agg_strict(c.name) AS names,
  json_object_agg_strict(c.id, c.phone)::text AS phone_by_id,
  jsonb_object_agg_unique(c.id, c.phone)::text AS unique_phone_by_id,
  json_object_agg_unique_strict(c.id, c.phone)::text AS known_phone_by_id
FROM member c
GROUP BY c.team_id
--> { team_id: number; phones: string[]; names: string[]; phone_by_id: string; unique_phone_by_id: string; known_phone_by_id: string }

--# when a _strict JSON aggregate has a FILTER
--# then a FILTER that can reject the whole group makes it nullable
SELECT c.team_id, jsonb_agg_strict(c.name) FILTER (WHERE c.phone IS NOT NULL) AS reachable
FROM member c
GROUP BY c.team_id
--> { team_id: number; reachable: string[] | null }

--# when a _strict JSON aggregate is a window function
--# then only a frame without the current row makes it nullable
SELECT
  c.id,
  jsonb_agg_strict(c.phone) OVER (PARTITION BY c.team_id ORDER BY c.id) AS phones_so_far,
  jsonb_agg_strict(c.phone) OVER (PARTITION BY c.team_id ORDER BY c.id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS earlier_phones
FROM member c
--> { id: number; phones_so_far: string[]; earlier_phones: string[] | null }
