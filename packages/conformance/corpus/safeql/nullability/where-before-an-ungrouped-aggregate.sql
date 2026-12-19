--# setup
CREATE TABLE member (
  id integer PRIMARY KEY,
  first_name text NOT NULL,
  team_id integer
);

INSERT INTO member VALUES (1, 'Ada', 1), (2, 'Alan', NULL);

--# when WHERE tests a setting that the select list returns
--# then a query without an aggregate keeps the WHERE's proof
SELECT first_name, current_setting('app.team', true) AS team FROM member WHERE current_setting('app.team', true) IS NOT NULL
--> { first_name: string; team: string }

--# then a GROUP BY query keeps the WHERE's proof
SELECT first_name, count(*) AS members, current_setting('app.team', true) AS team
FROM member
WHERE current_setting('app.team', true) IS NOT NULL
GROUP BY first_name
--> { first_name: string; members: string; team: string }

--# then an aggregate without GROUP BY returns a row anyway, so it's nullable
SELECT count(*) AS members, current_setting('app.team', true) AS team FROM member WHERE current_setting('app.team', true) IS NOT NULL
--> { members: string; team: string | null }

--# when the aggregate is only in ORDER BY, DISTINCT ON or HAVING
--# then ORDER BY count() still returns a row, so the setting is nullable
SELECT current_setting('app.team', true) AS team FROM member WHERE current_setting('app.team', true) IS NOT NULL ORDER BY count(*)
--> { team: string | null }

--# then DISTINCT ON count() still returns a row, so the setting is nullable
SELECT DISTINCT ON (count(*)) current_setting('app.team', true) AS team
FROM member
WHERE current_setting('app.team', true) IS NOT NULL
--> { team: string | null }

--# then HAVING without GROUP BY still returns a row, so the setting is nullable
SELECT current_setting('app.team', true) AS team FROM member WHERE current_setting('app.team', true) IS NOT NULL HAVING count(*) >= 0
--> { team: string | null }

--# when the aggregate is written in another form
--# then count written as a field of the row still returns a row
SELECT current_setting('app.team', true) AS team, m.count AS members, (m).count AS also_members
FROM member m
WHERE current_setting('app.team', true) IS NOT NULL
--> { team: string | null; members: string | null; also_members: string | null }
--~ members is never null: m.count is count(m), which gives 0 for no rows
--~ also_members is never null: (m).count is count(m), which gives 0 for no rows

--# then count() of the outer rows inside a subquery still returns a row
SELECT current_setting('app.team', true) AS team, (SELECT count(m.id)) AS members
FROM member m
WHERE current_setting('app.team', true) IS NOT NULL
--> { team: string | null; members: string }

--# then json_arrayagg() and json_objectagg() still return a row
SELECT current_setting('app.team', true) AS team, json_arrayagg(m.id)::text AS ids, json_objectagg(m.first_name : m.id) AS names
FROM member m
WHERE current_setting('app.team', true) IS NOT NULL
--> { team: string | null; ids: string | null; names: any }
