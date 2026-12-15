--# setup

CREATE TABLE team (
  id integer PRIMARY KEY
);

CREATE TABLE member (
  id integer PRIMARY KEY,
  team_id integer NOT NULL REFERENCES team(id),
  is_active boolean NOT NULL,
  is_admin boolean
);

--# when an AND tests that count() is positive
--# then the AND's aggregates of non-null inputs are non-null
SELECT count(*) > 0 AND bool_and(m.is_active) AS all_active, count(m.id) >= 1 AND max(m.id) > 0 AS any_positive FROM member m
--> { all_active: boolean; any_positive: boolean }

--# then a LATERAL aggregate guarded by count(*) is non-null
SELECT x.all_active FROM team t CROSS JOIN LATERAL (SELECT count(*) > 0 AND bool_and(m.is_active) AS all_active FROM member m WHERE m.team_id = t.id) x
--> { all_active: boolean }

--# then an aggregate of a nullable input stays nullable
SELECT count(*) > 0 AND bool_and(m.is_admin) AS all_admins FROM member m
--> { all_admins: boolean | null }
--~ all_admins is never null: bool_and() is NULL only when every is_admin is, and no seeded state has only NULL is_admin

--# then a count() compared with another bound stays nullable
SELECT count(*) >= 0 AND bool_and(m.is_active) AS all_active FROM member m
--> { all_active: boolean | null }

--# then an OR with a positive count() stays nullable
SELECT count(*) > 0 OR bool_and(m.is_active) AS all_active FROM member m
--> { all_active: boolean | null }

--# then a count() in a subquery does not guard the outer aggregate
SELECT (SELECT count(*) FROM team) > 0 AND bool_and(m.is_active) AS all_active FROM member m
--> { all_active: boolean | null }
--~ all_active is never null: bool_and() is NULL only over no member rows, and the seed always gives team and member rows together
