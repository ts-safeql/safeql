--# setup
CREATE TABLE member (
  id integer PRIMARY KEY,
  first_name text NOT NULL,
  nickname text,
  team_id integer
);

INSERT INTO member VALUES (1, 'Ann', NULL, NULL), (2, 'Bob', 'bobby', 7), (3, 'Cy', '', NULL), (4, 'Di', NULL, 3);

--# when a CASE arm is guarded by a test of the column it returns
--# then an arm guarded by a comparison returns the column as non-null
SELECT CASE WHEN nickname <> '' THEN nickname ELSE first_name END AS shown FROM member
--> { shown: string }

--# then an arm after an IS NULL arm returns the column as non-null
SELECT CASE WHEN nickname IS NULL THEN 'none' WHEN team_id > 0 THEN nickname ELSE 'solo' END AS shown FROM member
--> { shown: string }

--# then a simple CASE arm that matches a value returns the column as non-null
SELECT CASE nickname WHEN 'bobby' THEN nickname ELSE first_name END AS shown FROM member
--> { shown: string }

--# then the ELSE of a simple CASE returns the column as nullable
SELECT CASE nickname WHEN 'bobby' THEN first_name ELSE nickname END AS shown FROM member
--> { shown: string | null }

--# then a simple CASE over a row matches a NULL field, so it stays nullable
SELECT CASE ROW(nickname, 1) WHEN ROW(NULL::text, 1) THEN nickname ELSE first_name END AS shown FROM member
--> { shown: string | null }

--# when a CASE arm is guarded by a test of another column
--# then the arm's column stays nullable
SELECT CASE WHEN team_id IS NOT NULL THEN nickname ELSE first_name END AS shown FROM member
--> { shown: string | null }

--# then an arm guarded by an OR of two tests stays nullable
SELECT CASE WHEN nickname <> '' OR team_id > 0 THEN nickname ELSE first_name END AS shown FROM member
--> { shown: string | null }
