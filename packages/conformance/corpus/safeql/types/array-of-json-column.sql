--# setup
CREATE TABLE item (id int PRIMARY KEY, notes jsonb[] NOT NULL);

--# when a column is an array of jsonb
--# then its elements can hold any JSON value
SELECT i.notes, i.notes[1] AS first_note FROM item i
--> { notes: any[]; first_note: any }
