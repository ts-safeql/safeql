--# setup
CREATE TABLE member (
  id integer PRIMARY KEY,
  first_name text NOT NULL,
  team_id integer
);

CREATE TABLE team (
  id integer PRIMARY KEY,
  lead_id integer
);

INSERT INTO member VALUES (1, 'Ada', NULL), (2, 'Ada', 1);
INSERT INTO team VALUES (1, 2);

--# when an inner join's ON tests a left-joined table
--# then the left-joined columns are non-null
SELECT m.first_name, t.id AS team_id, lead.first_name AS lead_name
FROM member m
LEFT JOIN team t ON t.id = m.team_id
JOIN member lead ON lead.id = t.lead_id
--> { first_name: string; team_id: number; lead_name: string }

--# when a nested join reuses the alias of a left-joined table
--# then its ON leaves the left-joined columns nullable
SELECT m.first_name, t.id AS team_id
FROM member m
LEFT JOIN team t ON t.id = m.team_id
JOIN (team t JOIN member lead ON lead.id = t.lead_id) AS led ON led.first_name = m.first_name
--> { first_name: string; team_id: number | null }
