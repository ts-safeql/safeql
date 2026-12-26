--# setup
CREATE TABLE note (
  id integer PRIMARY KEY,
  title xml NOT NULL,
  body xml
);

INSERT INTO note VALUES (1, '<h1>Plan</h1>', NULL), (2, '<h1>Tasks</h1>', '<p>Ship</p>');

--# when xmlconcat() joins XML columns
--# then one not-null column makes the result non-null
SELECT xmlconcat(title, body) AS page FROM note
--> { page: string }

--# then the result is nullable when every column can be NULL
SELECT xmlconcat(body) AS page FROM note
--> { page: string | null }
