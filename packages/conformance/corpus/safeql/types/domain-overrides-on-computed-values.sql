--# options {"overrides":{"types":{"member_id":"MemberId"}}}

--# setup
CREATE DOMAIN member_id AS int;
CREATE DOMAIN labels AS text[];

CREATE TABLE member (
  id member_id PRIMARY KEY,
  inviter_id member_id,
  age int NOT NULL
);

INSERT INTO member VALUES (1, NULL, 30), (2, 1, 31), (3, 3, 32);

CREATE FUNCTION get_id() RETURNS member_id LANGUAGE plpgsql AS $$
BEGIN
  RETURN (SELECT m.inviter_id FROM member m WHERE m.id = 1);
END $$;

--# when every input is of a domain with an override
--# then COALESCE and GREATEST use the override
SELECT coalesce(inviter_id, id) AS root_id, greatest(id, inviter_id) AS last_id FROM member
--> { root_id: MemberId; last_id: MemberId }

--# then CASE uses the override
SELECT CASE WHEN age > 30 THEN id ELSE inviter_id END AS shown_id FROM member
--> { shown_id: MemberId | null }

--# then a UNION uses the override
SELECT id FROM member UNION SELECT inviter_id FROM member
--> { id: MemberId | null }

--# then a scalar subquery uses the override
SELECT (SELECT o.id FROM member o WHERE o.id = m.inviter_id) AS inviter FROM member m
--> { inviter: MemberId | null }

--# then a scalar subquery with a UNION uses the override
SELECT (SELECT id FROM member UNION SELECT inviter_id FROM member ORDER BY 1 DESC LIMIT 1) AS last_id
--> { last_id: MemberId | null }

--# then a window function uses the override
SELECT lag(id) OVER (ORDER BY id) AS previous_id FROM member
--> { previous_id: MemberId | null }

--# when a value is cast to the domain or returned as it by a function
--# then the column uses the override
SELECT age::member_id AS id, get_id() AS found_id FROM member
--> { id: MemberId; found_id: MemberId | null }

--# when an input is of the base type
--# then the column keeps the base type
SELECT coalesce(inviter_id, age) AS number, coalesce(inviter_id, 0) AS or_zero FROM member
--> { number: number; or_zero: number }

--# then a UNION with the base type keeps the base type
SELECT id FROM member UNION ALL SELECT age FROM member
--> { id: number }

--# when NULLIF compares two values of the domain
--# then the column keeps the base type
SELECT nullif(id, inviter_id) AS other_id, nullif(id, id) AS none FROM member
--> { other_id: number | null; none: number | null }

--# when a nested array is cast to a domain over an array
--# then the column keeps both levels
SELECT ARRAY[ARRAY['a'], ARRAY['b']]::labels AS pairs, ARRAY['a']::labels AS labels
--> { pairs: string[][]; labels: string[] }
