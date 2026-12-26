--# setup
CREATE TYPE size AS ENUM ('small', 'large');

CREATE FUNCTION size_name(size) RETURNS text
  LANGUAGE sql IMMUTABLE AS $$ SELECT NULL::text $$;

CREATE CAST (size AS text) WITH FUNCTION size_name(size) AS IMPLICIT;

CREATE FUNCTION trunc(smallint) RETURNS integer
  LANGUAGE sql IMMUTABLE AS $$ SELECT nullif(coalesce($1, 0), 7)::integer $$;

CREATE TABLE item (
  id integer PRIMARY KEY,
  size size NOT NULL,
  n smallint NOT NULL,
  stock smallint,
  amount real NOT NULL
);

INSERT INTO item VALUES (1, 'small', 7, 3, 1.5), (2, 'large', 8, NULL, 2.5);

--# when a user-defined cast converts the argument of a built-in function
--# then the result is nullable
SELECT substring(size FROM 1 FOR 2) AS start FROM item
--> { start: string | null }

--# when a user function is a closer match than the built-in ones
--# then its result is nullable, and the built-in one is a number
SELECT trunc(n) AS n_whole, trunc(amount) AS amount_whole FROM item
--> { n_whole: number | null; amount_whole: number }

--# then a WHERE on the user function keeps its argument nullable
SELECT stock FROM item WHERE trunc(stock) IS NOT NULL
--> { stock: number | null }
