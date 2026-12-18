--# setup
CREATE TABLE member (
  id integer PRIMARY KEY,
  nickname text
);

INSERT INTO member VALUES (1, NULL), (2, 'x');

--# when a window function sits behind an AND that tests its argument
--# then first_value() can still read a NULL from another row
SELECT nickname IS NOT NULL AND first_value(nickname) OVER (ORDER BY id) = 'x' AS matched FROM member
--> { matched: boolean | null }

--# then a column beside it is still non-null behind the AND
SELECT nickname IS NOT NULL AND nickname = 'x' AND count(*) OVER () > 0 AS matched FROM member
--> { matched: boolean }

--# when WHERE tests the argument of a window function
--# then first_value() reads only rows that passed the test
SELECT first_value(nickname) OVER (ORDER BY id) AS first FROM member WHERE nickname IS NOT NULL
--> { first: string }
