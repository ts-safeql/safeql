--# setup
CREATE SCHEMA plain;
CREATE SCHEMA wrapped;
CREATE DOMAIN plain.bool AS text;
CREATE DOMAIN plain.numeric AS text;
CREATE DOMAIN plain.text AS integer;
CREATE TYPE wrapped.text AS (v integer);

--# when jsonb null is cast to a text domain named like a built-in type
--# then the cast is the text 'null', not an error and not SQL null
SELECT ('null'::jsonb)::plain.bool AS flag, ('null'::jsonb)::plain.numeric AS amount
--> { flag: string; amount: string }

--# when jsonb_build_object() gets constants cast to types named text
--# then each value has the type it was cast to, not the text written
SELECT jsonb_build_object('n', '5'::plain.text, 'w', '( 5 )'::wrapped.text) AS j
--> { j: { n: number; w: { v: number | null } } }
