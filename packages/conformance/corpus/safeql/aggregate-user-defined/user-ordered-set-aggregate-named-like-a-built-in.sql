--# setup
CREATE FUNCTION keep_nothing(state text, value text) RETURNS text LANGUAGE sql AS $$ SELECT NULL::text $$;
CREATE FUNCTION pick_nothing(state text, fraction float8) RETURNS text LANGUAGE sql AS $$ SELECT NULL::text $$;
CREATE AGGREGATE percentile_disc(float8 ORDER BY text) (SFUNC = keep_nothing, STYPE = text, FINALFUNC = pick_nothing);

CREATE TABLE member (
  id integer PRIMARY KEY,
  name text NOT NULL,
  age integer NOT NULL
);

INSERT INTO member VALUES (1, 'a', 3), (2, 'b', 5);

--# when a user ordered-set aggregate matches the WITHIN GROUP input exactly
--# then percentile_disc() over text calls it and can return NULL
SELECT percentile_disc(0.5) WITHIN GROUP (ORDER BY name) AS middle FROM member GROUP BY id > 0
--> { middle: string | null }

--# then percentile_disc() over a number calls the built-in and is non-null
SELECT percentile_disc(0.5) WITHIN GROUP (ORDER BY age) AS middle FROM member GROUP BY id > 0
--> { middle: number }
