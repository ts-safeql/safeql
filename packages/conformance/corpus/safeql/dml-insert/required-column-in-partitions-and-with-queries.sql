--# setup
CREATE TABLE item (id int PRIMARY KEY, title text NOT NULL);

CREATE TABLE visit (id int, region int, label text NOT NULL) PARTITION BY LIST (region);
CREATE TABLE visit_1 PARTITION OF visit FOR VALUES IN (1);

CREATE FUNCTION fill_label() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.label := 'filled'; RETURN NEW; END $$;

CREATE TRIGGER fill_label BEFORE INSERT ON visit_1 FOR EACH ROW EXECUTE FUNCTION fill_label();

--# when an INSERT omits a required column
--# then it passes if a trigger on a partition can fill the column
INSERT INTO visit (id, region) VALUES (1, 1)
--> none

--# then it fails inside a WITH query too
WITH added AS (INSERT INTO item (id) VALUES (1) RETURNING id)
SELECT id FROM added
--> !! postgres-error: null value in column "title" violates not-null constraint\nHint: Column "title" is not nullable and has no default value.
