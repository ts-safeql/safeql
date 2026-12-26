--# setup
CREATE TABLE team (
  id integer PRIMARY KEY,
  suffix text NOT NULL,
  suffix_start integer NOT NULL
);

CREATE TABLE member (
  id integer PRIMARY KEY,
  nickname text
);

CREATE FUNCTION teams_from(first_id integer) RETURNS SETOF team
  LANGUAGE plpgsql STABLE AS $$ BEGIN RETURN QUERY SELECT * FROM team WHERE id >= first_id; END $$;

INSERT INTO team VALUES (-1, 'na', 3), (-2, 'bo', 1);
INSERT INTO member VALUES (-1, 'anna'), (-2, NULL);

--# when EXISTS compares a nullable column with the rows of a function
--# then the column is non-null
SELECT m.nickname
FROM member m
WHERE EXISTS (SELECT 1 FROM teams_from(-5) f WHERE substring(m.nickname, f.suffix_start) = f.suffix)
--> { nickname: string }

--# then it is non-null when the function is in a NATURAL JOIN too
SELECT m.nickname
FROM member m
WHERE EXISTS (
  SELECT 1
  FROM team t NATURAL JOIN teams_from(-5) f
  WHERE substring(m.nickname, f.suffix_start) = f.suffix
)
--> { nickname: string }
