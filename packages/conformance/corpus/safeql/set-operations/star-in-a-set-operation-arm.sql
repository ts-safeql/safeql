--# setup
CREATE TABLE member (
  id integer PRIMARY KEY,
  email text NOT NULL
);

CREATE TABLE request (
  id integer PRIMARY KEY,
  note text
);

--# when an arm of a set operation selects with a star
--# then SELECT * in both UNION ALL arms keeps id and email non-null
SELECT * FROM member
UNION ALL
SELECT * FROM member
--> { id: number; email: string }

--# then a column named after the star stays non-null
SELECT *, email AS contact FROM member
UNION ALL
SELECT *, email FROM member
--> { id: number; email: string; contact: string }

--# then a star over the nulled side of a LEFT JOIN is nullable
SELECT r.id AS request_id, m.* FROM request r LEFT JOIN member m ON m.email = r.note
UNION ALL
SELECT r.id, m.* FROM request r LEFT JOIN member m ON m.email = r.note
--> { request_id: number; id: number | null; email: string | null }
