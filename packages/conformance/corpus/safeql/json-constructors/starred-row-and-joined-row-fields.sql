--# setup
CREATE TABLE member (id int NOT NULL, name text NOT NULL);
CREATE TABLE team (team_id int NOT NULL);

INSERT INTO member VALUES (1, 'Ana');

--# when a ROW() is converted to JSON
--# then a star adds one field per column and a whole row is one field
SELECT to_json(ROW(m.*, 3)) AS starred, to_json(ROW(m, 3)) AS whole FROM member m
--> { starred: { f1: number; f2: string; f3: number }; whole: { f1: { id: number; name: string }; f2: number } }

--# when the row of an aliased LEFT JOIN is converted to JSON
--# then the fields of the joined side are nullable
SELECT row_to_json(j) AS joined FROM (member LEFT JOIN team ON false) AS j
--> { joined: { id: number; name: string; team_id: number | null } | null }
--~ joined is never null: the engine does not track whether the row of a join alias is present

--# when a JSON array is built with no arguments
--# then it comes back as an array of any
SELECT jsonb_build_array() AS empty
--> { empty: any[] }
