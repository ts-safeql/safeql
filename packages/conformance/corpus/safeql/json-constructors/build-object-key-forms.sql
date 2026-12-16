--# setup

CREATE TABLE item (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  title text NOT NULL,
  body text
);

--# when object keys come from arrays or columns
--# then json_object() of a key array and a value array comes back as any
SELECT json_object(ARRAY['title', 'body'], ARRAY[p.title, p.body]) AS pairs
FROM item p
--> { pairs: any }

--# then jsonb_object() of a flat text array comes back as any
SELECT jsonb_object('{a,1,b,2}'::text[]) AS flat
--> { flat: any }

--# then a column as the key makes the object any
SELECT jsonb_build_object(p.title, p.id) AS by_title
FROM item p
--> { by_title: any }

--# when object keys are repeated, non-text or unpaired
--# then a repeated key is typed by the last value in json and jsonb
SELECT jsonb_build_object('a', 1, 'a', 'x') AS jsonb_last, json_build_object('a', 1, 'a', 'x') AS json_both
--> { jsonb_last: { a: 'x' }; json_both: { a: 'x' } }

--# then number and boolean keys become their text
SELECT jsonb_build_object(1, p.id, true, p.title) AS j
FROM item p
--> { j: { '1': number; true: string } }

--# then the query fails because a key has no value
SELECT json_build_object('id', p.id, 'title') AS j
FROM item p
--> !! json-object-odd-arguments: argument list must have even number of elements\nHint: The arguments of json_build_object() must consist of alternating keys and values.

--# when the arguments are passed as a VARIADIC array
--# then the built object comes back as any
SELECT jsonb_build_object(VARIADIC ARRAY['a', 'b', 'c', 'd']) AS j
--> { j: any }
