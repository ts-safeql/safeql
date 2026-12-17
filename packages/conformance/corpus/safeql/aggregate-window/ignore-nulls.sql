--# min_version 190000

--# setup

CREATE TABLE member (id int PRIMARY KEY, name text NOT NULL, nickname text);
INSERT INTO member VALUES (1, 'Ada', NULL), (2, 'Grace', 'Amazing');

--# when a window function says what to do with NULLs
--# then IGNORE NULLS is nullable, as every value can be NULL
SELECT first_value(nickname) IGNORE NULLS OVER (ORDER BY id) AS value FROM member
--> { value: string | null }

--# then lag() is nullable, as the first row has no row before it
SELECT lag(name) IGNORE NULLS OVER (ORDER BY id) AS value FROM member
--> { value: string | null }

--# then RESPECT NULLS gives the types of the plain call
SELECT first_value(name) RESPECT NULLS OVER (ORDER BY id) AS value, first_value(nickname) RESPECT NULLS OVER (ORDER BY id) AS maybe FROM member
--> { value: string; maybe: string | null }
