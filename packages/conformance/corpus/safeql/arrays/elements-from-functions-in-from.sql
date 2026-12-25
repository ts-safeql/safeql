--# setup
CREATE TYPE item_state AS ENUM ('draft', 'live');
CREATE DOMAIN price AS numeric(10, 2) CHECK (VALUE >= 0);
CREATE DOMAIN rank AS integer CHECK (VALUE > 0);
CREATE DOMAIN labels AS text[];

CREATE TABLE item (
  id int PRIMARY KEY,
  tags jsonb NOT NULL CHECK (jsonb_typeof(tags) = 'array'),
  attributes jsonb NOT NULL CHECK (jsonb_typeof(attributes) = 'object')
);

CREATE FUNCTION list_words() RETURNS SETOF text
LANGUAGE plpgsql AS $$ BEGIN RETURN NEXT 'a'; RETURN NEXT NULL; END $$;

CREATE FUNCTION list_scores() RETURNS SETOF integer
LANGUAGE plpgsql AS $$ BEGIN RETURN NEXT 1; RETURN NEXT NULL; END $$;

CREATE FUNCTION list_states() RETURNS SETOF item_state
LANGUAGE plpgsql AS $$ BEGIN RETURN NEXT 'draft'; RETURN NEXT NULL; END $$;

CREATE FUNCTION list_prices() RETURNS SETOF price
LANGUAGE plpgsql AS $$ BEGIN RETURN NEXT 1.5; RETURN NEXT NULL; END $$;

CREATE FUNCTION list_ranks() RETURNS SETOF rank
LANGUAGE plpgsql AS $$ BEGIN RETURN NEXT 1; RETURN NEXT NULL; END $$;

CREATE FUNCTION list_periods() RETURNS SETOF int4range
LANGUAGE plpgsql AS $$ BEGIN RETURN NEXT '[1,5)'; RETURN NEXT NULL; END $$;

CREATE FUNCTION list_pairs() RETURNS SETOF integer[]
LANGUAGE plpgsql AS $$ BEGIN RETURN NEXT ARRAY[1, 2]; RETURN NEXT ARRAY[3, 4]; END $$;

CREATE FUNCTION list_labels() RETURNS SETOF labels
LANGUAGE plpgsql AS $$ BEGIN RETURN NEXT ARRAY['a']; RETURN NEXT NULL; END $$;

CREATE FUNCTION list_notes() RETURNS TABLE (stars integer, body text)
LANGUAGE plpgsql AS $$ BEGIN RETURN QUERY VALUES (5, 'good'), (NULL, NULL); END $$;

CREATE FUNCTION split_first(items anyarray, OUT first anyelement, OUT rest anyarray)
LANGUAGE plpgsql AS $$ BEGIN first := items[1]; rest := items[2:]; END $$;

INSERT INTO item VALUES
  (1, '["new", null]', '{"color": "red", "size": null}'),
  (2, '[]', '{}');

--# when an array collects the text of JSON array elements
--# then array_agg() has nullable elements
SELECT id, (SELECT array_agg(tag) FROM jsonb_array_elements_text(item.tags) AS tag) AS tags FROM item
--> { id: number; tags: (string | null)[] | null }

--# then ARRAY() has nullable elements
SELECT id, ARRAY(SELECT tag FROM jsonb_array_elements_text(item.tags) AS tag) AS tags FROM item
--> { id: number; tags: (string | null)[] }

--# then array_agg() has no null inside when WHERE removes the nulls
SELECT id, (SELECT array_agg(value) FROM jsonb_array_elements_text(item.tags) WHERE value IS NOT NULL) AS tags FROM item
--> { id: number; tags: string[] | null }

--# when an array collects the columns of another JSON function
--# then array_agg() of the keys of jsonb_each_text() has no null inside
SELECT id, (SELECT array_agg(key) FROM jsonb_each_text(item.attributes)) AS keys FROM item
--> { id: number; keys: string[] | null }

--# then ARRAY() of the values of jsonb_each_text() has nullable elements
SELECT id, ARRAY(SELECT value FROM jsonb_each_text(item.attributes)) AS sizes FROM item
--> { id: number; sizes: (string | null)[] }

--# then a column of jsonb_to_recordset() gives nullable elements
SELECT ARRAY(SELECT r.stars FROM jsonb_to_recordset('[{"stars": 5}, {}]') AS r (name text, stars integer)) AS stars
--> { stars: (number | null)[] }

--# when an array collects what a PL/pgSQL function returns
--# then text and integer elements are nullable
SELECT ARRAY(SELECT w FROM list_words() AS w) AS words, ARRAY(SELECT s FROM list_scores() AS s) AS scores
--> { words: (string | null)[]; scores: (number | null)[] }

--# then array_agg() has nullable elements for each group
SELECT item.id, array_agg(w) AS words FROM item, list_words() AS w GROUP BY item.id
--> { id: number; words: (string | null)[] }

--# then enum, domain and range elements are nullable
SELECT ARRAY(SELECT s FROM list_states() AS s) AS states, ARRAY(SELECT p FROM list_prices() AS p) AS prices, ARRAY(SELECT r FROM list_ranks() AS r) AS ranks, ARRAY(SELECT p FROM list_periods() AS p) AS periods
--> { states: ('draft' | 'live' | null)[]; prices: (string | null)[]; ranks: (string | null)[]; periods: (string | null)[] }

--# then the columns of RETURNS TABLE give nullable elements
SELECT ARRAY(SELECT stars FROM list_notes()) AS stars, ARRAY(SELECT n.body FROM list_notes() AS n) AS bodies
--> { stars: (number | null)[]; bodies: (string | null)[] }

--# then integer arrays are collected into a 2D array
SELECT ARRAY(SELECT p FROM list_pairs() AS p) AS pairs, ARRAY(SELECT p[1] FROM list_pairs() AS p) AS firsts
--> { pairs: number[][]; firsts: (number | null)[] }

--# then ARRAY() of a domain over an array has one nullable string per array
SELECT ARRAY(SELECT l FROM list_labels() AS l) AS labels
--> { labels: (string | null)[] }

--# then array_agg() of a domain over an array is a 2D array
SELECT item.id, array_agg(l) AS labels, array_agg(l[1]) AS firsts FROM item, list_labels() AS l WHERE l IS NOT NULL GROUP BY item.id
--> { id: number; labels: string[][]; firsts: (string | null)[] }

--# then arrays from an OUT parameter of type anyarray are unknown elements
SELECT ARRAY(SELECT s.rest FROM split_first(ARRAY[1, 2, 3]) AS s) AS rests
--> { rests: unknown[] }

--# when unnest() pads the shorter of two arrays
--# then the elements collected from it are nullable
SELECT ARRAY(SELECT name FROM unnest(ARRAY[1, 2], ARRAY['a']) AS u (id, name)) AS names
--> { names: (string | null)[] }

--# when ROWS FROM puts an array that holds a NULL beside a longer set
--# then its elements are nullable, also inside JSON
SELECT r.parts, to_jsonb(r.parts) AS json
FROM ROWS FROM (string_to_array('a,,b', ',', ''), generate_series(1, 2)) AS r (parts, place)
--> { parts: (string | null)[] | null; json: (string | null)[] | null }

--# then a two-dimensional array keeps its levels inside JSON
SELECT to_jsonb(r.grid) AS grid
FROM ROWS FROM (array_fill(0, ARRAY[2, 2]), generate_series(1, 2)) AS r (grid, place)
--> { grid: number[][] | null }
