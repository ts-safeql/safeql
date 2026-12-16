--# setup
CREATE FUNCTION pick(date, date) RETURNS text LANGUAGE sql AS $$ SELECT 'date' $$;
CREATE FUNCTION pick(date, int) RETURNS int LANGUAGE sql AS $$ SELECT 1 $$;
CREATE TABLE item (day date NOT NULL);

--# when several operators or functions fit an untyped constant
--# then it is read as the type of the other argument
SELECT jsonb_build_object('days', i.day - '2020-01-01', 'picked', pick(i.day, NULL)) AS read FROM item i
--> { read: { days: number; picked: string | null } }
