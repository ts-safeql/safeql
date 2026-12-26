--# options {"checkUnions":true}

--# setup
CREATE DOMAIN team_role AS text CHECK (VALUE IN ('lead', 'guest'));

CREATE TABLE member (
  id int PRIMARY KEY,
  role team_role NOT NULL,
  next_role team_role
);

CREATE TABLE team (
  lead_role team_role NOT NULL CHECK (lead_role = 'lead')
);

INSERT INTO member VALUES (1, 'lead', NULL), (2, 'guest', 'lead');
INSERT INTO team VALUES ('lead');

CREATE FUNCTION list_roles() RETURNS TABLE (role team_role) LANGUAGE plpgsql AS $$
BEGIN
  RETURN QUERY SELECT m.next_role FROM member m;
END $$;

CREATE FUNCTION list_teams() RETURNS SETOF team LANGUAGE plpgsql AS $$
BEGIN
  RETURN QUERY SELECT 'guest'::team_role;
  RETURN QUERY SELECT NULL::team_role;
END $$;

--# when a function in FROM returns a column of a domain with a CHECK
--# then the column has the values the domain allows
SELECT x.role FROM list_roles() x
--> { role: 'lead' | 'guest' | null }

--# when the row type's table has a stricter CHECK than the domain
--# then the column has the domain's values, not the table's
SELECT x.lead_role FROM list_teams() x
--> { lead_role: 'lead' | 'guest' | null }

--# when an expression keeps the domain
--# then the column has the values the domain allows
SELECT coalesce(next_role, role) AS role FROM member
--> { role: 'lead' | 'guest' }

--# when an expression turns the value into text
--# then the column is a string
SELECT coalesce(next_role, 'none') AS role, upper(role) AS label FROM member
--> { role: string; label: string }

--# when both sides of a UNION read a column with a stricter CHECK
--# then the column has only the values the table allows
SELECT lead_role FROM team UNION SELECT lead_role FROM team
--> { lead_role: 'lead' }

--# when a WITH RECURSIVE query that never reads itself adds text to the domain
--# then the column is a string
WITH RECURSIVE label (name) AS (
  SELECT role FROM member
  UNION ALL
  SELECT 'none'::text
)
SELECT name FROM label
--> { name: string }
