--# setup
CREATE FUNCTION count_matches(int, text) RETURNS int LANGUAGE sql AS $$ SELECT 5 $$;
CREATE OPERATOR ~~ (LEFTARG = int, RIGHTARG = text, FUNCTION = count_matches);
CREATE TABLE item (id int NOT NULL, title text NOT NULL);

--# when LIKE runs a user-defined operator
--# then it has the type the operator returns
SELECT jsonb_build_object('matches', i.id LIKE i.title, 'same', i.title LIKE 'a%') AS j FROM item i
--> { j: { matches: number | null; same: boolean } }
