--# setup
CREATE TABLE ticket (id int NOT NULL, status text NOT NULL, dept int);
CREATE VIEW open_ticket AS SELECT id, dept FROM ticket;
CREATE TYPE size AS (width int, unit text);

INSERT INTO ticket VALUES (1, 'open', NULL);

--# when a table in FROM renames its columns
--# then the JSON of its row keeps the table's own column names
SELECT to_jsonb(t) AS doc FROM ticket AS t (num, state)
--> { doc: { id: number; status: string; dept: number | null } }

--# then json_agg() of its star keeps them too
SELECT json_agg(t.*) AS docs FROM ticket AS t (num, state)
--> { docs: { id: number; status: string; dept: number | null }[] | null }
--~ docs is never null: the table has a row

--# then the JSON of a view's row keeps the view's column names
SELECT to_jsonb(v) AS doc FROM open_ticket AS v (num)
--> { doc: { id: number; dept: number | null } }

--# when a subquery, a WITH query or a join renames its columns
--# then the JSON of a subquery's row uses the new names
SELECT to_jsonb(t) AS doc FROM (SELECT id, dept FROM ticket) AS t (num)
--> { doc: { num: number; dept: number | null } }

--# then the JSON of a WITH query's row uses the new names
WITH t (num) AS (SELECT id, dept FROM ticket) SELECT to_jsonb(t) AS doc FROM t
--> { doc: { num: number; dept: number | null } }

--# then the JSON of a join's row uses the new names
SELECT to_jsonb(j) AS doc FROM (ticket CROSS JOIN (VALUES (1)) AS v (n)) AS j (num, state)
--> { doc: { num: number; state: string; dept: number | null; n: number } | null }
--~ doc is never null: the engine does not track whether the row of a join alias is present

--# when unnest() of a composite array renames the fields
--# then the JSON of its row keeps the field names of the type
SELECT to_jsonb(s) AS doc FROM unnest(ARRAY[ROW(NULL, NULL)::size]) AS s (w, u)
--> { doc: { width: any; unit: any } }

--# then a row number next to the fields brings the new names back
SELECT to_jsonb(s) AS doc FROM unnest(ARRAY[ROW(NULL, NULL)::size]) WITH ORDINALITY AS s (w, u, n)
--> { doc: { w: any; u: any; n: number } }
