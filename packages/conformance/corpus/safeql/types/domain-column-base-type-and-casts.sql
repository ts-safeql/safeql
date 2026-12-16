--# setup
CREATE DOMAIN positive_int AS integer CHECK (VALUE > 0);
CREATE DOMAIN short_code AS text NOT NULL CHECK (length(VALUE) <= 8);
CREATE DOMAIN maybe_note AS text;
CREATE DOMAIN email AS text CHECK (VALUE ~ '^[^@]+@[^@]+[.][^@]+$');

CREATE TABLE member (
  last_name text,
  code short_code,
  rank positive_int,
  note maybe_note,
  email email NOT NULL
);

--# when a column or value has a domain type
--# then unconstrained domain columns get their base type and are nullable
SELECT code, rank, note FROM member
--> { code: string | null; rank: number | null; note: string | null }
--~ code is never null: the short_code domain rejects NULL

--# then a NOT NULL text domain column is a non-null string
SELECT email FROM member
--> { email: string }

--# then a literal cast to a domain is non-null
SELECT 5::positive_int AS five, 'abc'::short_code AS code
--> { five: number; code: string }

--# then a nullable column cast to a domain is nullable
SELECT last_name::maybe_note AS n FROM member
--> { n: string | null }

--# then adding to an integer domain column gives a nullable number
SELECT rank + 1 AS next_rank FROM member
--> { next_rank: number | null }
