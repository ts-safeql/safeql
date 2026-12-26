--# setup
CREATE TABLE member (
  id integer PRIMARY KEY,
  first_name text NOT NULL,
  nickname text
);

CREATE TYPE money_pair AS (amount numeric, currency text);

CREATE FUNCTION current_rate(p_id integer)
RETURNS TABLE (currency text, rate numeric)
LANGUAGE plpgsql STABLE AS $$
BEGIN RETURN QUERY SELECT 'EUR', 1.1 WHERE p_id = 1 UNION ALL SELECT NULL, NULL WHERE p_id = 2; END $$;

CREATE FUNCTION contact_of(p_id integer, INOUT phone text, OUT city text)
LANGUAGE plpgsql STABLE AS $$ BEGIN phone := NULL; END $$;

CREATE FUNCTION loose_rows()
RETURNS SETOF record
LANGUAGE plpgsql STABLE AS $$ BEGIN RETURN QUERY VALUES (1, NULL), (NULL, 'one'); END $$;

CREATE FUNCTION price_of(p_id integer, OUT price money_pair)
LANGUAGE sql STABLE AS $$ SELECT (NULL, NULL)::money_pair $$;

CREATE FUNCTION labels_of(p_id integer)
RETURNS TABLE (label text)
LANGUAGE plpgsql STABLE AS $$ BEGIN RETURN QUERY VALUES ('new'), (NULL); END $$;

CREATE FUNCTION contact(p_id integer, OUT first_name text)
LANGUAGE plpgsql STABLE AS $$ BEGIN first_name := NULL; END $$;

CREATE FUNCTION contact(p_phone text, OUT first_name text)
LANGUAGE plpgsql STABLE AS $$ BEGIN first_name := NULL; END $$;

CREATE FUNCTION list_members()
RETURNS SETOF member
LANGUAGE plpgsql STABLE AS $$ BEGIN RETURN NEXT ROW(1, NULL, 'A')::member; RETURN NEXT NULL; END $$;

INSERT INTO member VALUES (1, 'Ada', 'A'), (2, 'Alan', NULL), (3, 'Grace', NULL);

--# when a star reads a table beside a PL/pgSQL function that RETURNS TABLE
--# then the star keeps id and first_name as the table declares them
SELECT m.*, r.* FROM member m LEFT JOIN current_rate(m.id) r ON true
--> { id: number; first_name: string; nickname: string | null; currency: string | null; rate: string | null }

--# then the same holds when the star comes from a subquery
SELECT * FROM (SELECT * FROM current_rate(1)) r RIGHT JOIN member m ON m.nickname = r.currency
--> { currency: string | null; rate: string | null; id: number; first_name: string; nickname: string | null }

--# then renamed columns WITH ORDINALITY keep their places
SELECT r.*, m.first_name
FROM member m LEFT JOIN current_rate(m.id) WITH ORDINALITY AS r (code, value, place) ON true
--> { code: string | null; value: string | null; place: string | null; first_name: string }

--# then to_jsonb() of its row has a key per column
SELECT to_jsonb(r) AS rate FROM current_rate(1) r
--> { rate: { currency: string | null; rate: number | null } }

--# when the function's columns are INOUT and OUT parameters
--# then first_name after them is non-null
SELECT c.*, m.first_name FROM member m LEFT JOIN contact_of(m.id, 'x') c ON true
--> { phone: string | null; city: string | null; first_name: string }

--# when the function is built in
--# then relname after its columns is non-null
SELECT a.*, c.relname FROM pg_class c LEFT JOIN aclexplode(c.relacl) a ON true
--> { grantor: number | null; grantee: number | null; privilege_type: string | null; is_grantable: boolean | null; relname: string }

--# when ROWS FROM lists a function with a column definition list beside another
--# then first_name after their columns is non-null
SELECT r.*, m.first_name
FROM member m LEFT JOIN ROWS FROM (loose_rows() AS (n integer, word text), current_rate(2)) AS r ON true
--> { n: number | null; word: string | null; currency: string | null; rate: string | null; first_name: string }

--# when a SQL function's single OUT parameter is a composite
--# then a NULL in its field currency is not hidden
SELECT p.*, m.first_name FROM member m, price_of(m.id) p
--> { amount: string | null; currency: string | null; first_name: string }

--# when a function returns one plain column and its alias is used as a value
--# then jsonb_agg() of the alias is an array of values, not of objects
SELECT (SELECT jsonb_agg(label) FROM jsonb_array_elements_text(n.labels) AS label) AS labels
FROM (VALUES ('["new"]'::jsonb), ('[]')) AS n (labels)
--> { labels: (string | null)[] | null }

--# then to_jsonb() and json_build_object() of the alias take the value too
SELECT to_jsonb(l) AS label, json_build_object('label', l) AS object FROM labels_of(1) AS l
--> { label: string | null; object: { label: string | null } }

--# when a named argument could belong to either overload
--# then first_name is the function's nullable column, not the member's
SELECT m.id, x.first_name FROM member m, LATERAL (SELECT first_name FROM contact(p_id => m.id) c) x
--> { id: number; first_name: string | null }

--# when a function returns rows of a table
--# then WHERE removes the null of the column it compares
SELECT f.id, f.first_name FROM list_members() f WHERE f.id = 1
--> { id: number; first_name: string | null }

--# then the column stays nullable when an OR lets a row of nulls pass
SELECT f.id FROM list_members() f WHERE f.id = 1 OR f.nickname IS NULL
--> { id: number | null }
