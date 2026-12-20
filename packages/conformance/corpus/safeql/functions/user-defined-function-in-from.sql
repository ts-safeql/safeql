--# setup
CREATE TABLE item (
  id integer PRIMARY KEY,
  name text NOT NULL,
  payload jsonb NOT NULL,
  extra jsonb,
  labels text[] NOT NULL,
  scores integer[],
  starts_at timestamptz NOT NULL,
  ends_at timestamptz
);

CREATE TYPE money_pair AS (amount numeric, currency text);

CREATE FUNCTION item_window(p_id integer)
RETURNS TABLE (item_id integer, day date, slot integer)
LANGUAGE sql STABLE AS $$
  SELECT e.id, d::date, row_number() OVER ()::integer
  FROM item e, generate_series(e.starts_at, coalesce(e.ends_at, e.starts_at), interval '1 day') d
  WHERE e.id = p_id
$$;

CREATE FUNCTION items_named(p_name text)
RETURNS SETOF item
LANGUAGE sql STABLE AS $$ SELECT * FROM item WHERE name = p_name $$;

CREATE FUNCTION loose_rows()
RETURNS SETOF record
LANGUAGE sql AS $$ SELECT 1, 'one'::text $$;

CREATE FUNCTION price_of(p_id integer)
RETURNS money_pair
LANGUAGE sql STABLE AS $$ SELECT 10::numeric, 'EUR'::text $$;

CREATE FUNCTION first_label(p_id integer)
RETURNS text
LANGUAGE sql STABLE AS $$ SELECT labels[1] FROM item WHERE id = p_id $$;

INSERT INTO item VALUES (-1, 'launch', '{}', NULL, '{}', NULL, now(), NULL);

--# when a user function returning TABLE is called in FROM
--# then every TABLE column takes the nullability of the body's column
SELECT w.item_id, w.day, w.slot FROM item_window(1) AS w
--> { item_id: number; day: Date; slot: number }

--# then a TABLE column left joined LATERAL is nullable
SELECT e.name, w.day FROM item e LEFT JOIN LATERAL item_window(e.id) AS w ON true
--> { name: string; day: Date | null }

--# when a user function returning SETOF a table is called in FROM
--# then the selected table columns keep the table's nullability
SELECT id, name, ends_at FROM items_named('launch')
--> { id: number; name: string; ends_at: Date | null }

--# then SELECT * keeps the table's nullability
SELECT * FROM items_named('launch')
--> { id: number; name: string; payload: any; extra: any; labels: string[]; scores: number[] | null; starts_at: Date; ends_at: Date | null }

--# when a user function returning a record, a composite or a scalar is in FROM
--# then the columns of a column definition list take the body's columns
SELECT r.n, r.word FROM loose_rows() AS r (n integer, word text)
--> { n: number; word: 'one' }

--# then the composite fields are nullable
SELECT p.amount, p.currency FROM price_of(1) AS p
--> { amount: string | null; currency: string | null }
--~ amount is never null: price_of() returns 10 and 'EUR'
--~ currency is never null: price_of() returns 10 and 'EUR'

--# then the scalar result is nullable
SELECT f FROM first_label(1) AS f
--> { f: string | null }

--# when a user function is called inside a WITH query
--# then the left joined day column is nullable
WITH windows AS (SELECT item_id, day FROM item_window(1))
SELECT e.name, w.day
FROM item e
LEFT JOIN windows w ON w.item_id = e.id
--> { name: string; day: Date | null }

--# when a user function returning a composite is called in FROM
--# then SELECT * gives one column per field
SELECT * FROM price_of(1)
--> { amount: string | null; currency: string | null }
--~ amount is never null: price_of() returns 10 and 'EUR'
--~ currency is never null: price_of() returns 10 and 'EUR'

--# then ARRAY() of its rows is an array of the composite
SELECT ARRAY(SELECT p FROM price_of(e.id) AS p) AS prices FROM item e
--> { prices: (string | null)[] }
