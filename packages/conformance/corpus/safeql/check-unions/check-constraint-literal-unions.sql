--# options {"checkUnions":true}

--# setup
CREATE TABLE request (
  id integer PRIMARY KEY,
  status text NOT NULL CHECK (status IN ('open', 'pending', 'closed')),
  priority text CHECK (priority IN ('low', 'high')),
  channel varchar(10) NOT NULL CHECK (channel = ANY (ARRAY['mail', 'phone'])),
  team text NOT NULL CHECK (length(team) > 0),
  member_id integer
);
CREATE TABLE note (
  request_id integer NOT NULL,
  body text NOT NULL
);

CREATE DOMAIN level_name AS text CHECK (VALUE IN ('junior', 'senior'));

CREATE TABLE member (
  id integer PRIMARY KEY,
  level level_name NOT NULL,
  maybe_level level_name,
  status text NOT NULL,
  tier text NOT NULL
);

ALTER TABLE member ADD CONSTRAINT member_status_list CHECK (status IN ('active', 'gone')) NOT VALID;
ALTER TABLE member ADD CONSTRAINT member_tier_list CHECK (tier IN ('gold', 'silver'));

--# when a query reads a column that has a CHECK constraint
--# then a CHECK IN list makes the column a union of the listed values
SELECT status FROM request
--> { status: 'open' | 'pending' | 'closed' }

--# then a nullable column with a CHECK IN list is a nullable union
SELECT priority FROM request
--> { priority: 'low' | 'high' | null }

--# then a CHECK = ANY (ARRAY[...]) makes the column a literal union
SELECT channel FROM request
--> { channel: 'mail' | 'phone' }

--# then a CHECK that is not a list leaves the column as string
SELECT team FROM request
--> { team: string }

--# then the preserved side of a RIGHT JOIN keeps its union
SELECT n.body, t.status
FROM note n
RIGHT JOIN request t ON t.id = n.request_id
--> { body: string | null; status: 'open' | 'pending' | 'closed' }

--# then a union column read through a WITH query keeps its union
WITH s AS (SELECT status, priority FROM request)
SELECT status, priority FROM s
--> { status: 'open' | 'pending' | 'closed'; priority: 'low' | 'high' | null }

--# then a UNION with another literal widens the column to string
SELECT status FROM request
UNION
SELECT 'archived'
--> { status: string }

--# then concatenating a union column gives string
SELECT status || '' AS s FROM request
--> { s: string }

--# when a domain CHECK lists the allowed values
--# then a domain column is the union, with null when the column allows it
SELECT level, maybe_level FROM member
--> { level: 'junior' | 'senior'; maybe_level: 'junior' | 'senior' | null }

--# then a domain column on the right side of a LEFT JOIN is a nullable union
SELECT t.id, m.level FROM request t LEFT JOIN member m ON m.id = t.member_id
--> { id: number; level: 'junior' | 'senior' | null }

--# when a CHECK is added with ALTER TABLE
--# then a NOT VALID CHECK leaves the column as string
SELECT status FROM member
--> { status: string }

--# then a validated CHECK makes the column a literal union
SELECT tier FROM member
--> { tier: 'gold' | 'silver' }
