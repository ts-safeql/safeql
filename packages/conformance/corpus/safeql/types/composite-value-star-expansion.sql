--# setup
CREATE TYPE money_pair AS (amount numeric, currency text);

CREATE TYPE no_fields AS ();

CREATE TABLE item (
  id integer PRIMARY KEY,
  name text NOT NULL,
  price money_pair,
  extra no_fields
);

INSERT INTO item VALUES (1, 'Lamp', (10, 'EUR'), ROW()), (2, 'Desk', NULL, NULL);

--# when a composite value is expanded with .*
--# then each field becomes a column
SELECT (price).*, name FROM item
--> { amount: string | null; currency: string | null; name: string }

--# then a composite with no fields adds no column
SELECT (extra).*, name, (price).currency FROM item
--> { name: string; currency: string | null }
