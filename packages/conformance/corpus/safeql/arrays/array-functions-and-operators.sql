--# setup

CREATE TABLE member (
  name text,
  email text NOT NULL
);

CREATE TABLE item (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  title text NOT NULL,
  stock int NOT NULL DEFAULT 0,
  images text[] NOT NULL DEFAULT '{}',
  related int[]
);

CREATE TABLE item_detail (
  grid int[][]
);

--# when elements or arrays are added to an array
--# then || of an array and an element or array gives a non-null array
SELECT p.images || p.title AS images_and_title, p.related || p.id AS related_and_self, p.images || ARRAY['x'] AS more
FROM item p
--> { images_and_title: string[]; related_and_self: number[]; more: string[] }

--# then array_append(), array_prepend() and array_cat() give non-null arrays
SELECT array_append(p.related, p.stock) AS appended, array_prepend(p.title, p.images) AS prepended, array_cat(p.images, p.images) AS doubled
FROM item p
--> { appended: number[]; prepended: string[]; doubled: string[] }

--# when an array is subscripted or sliced
--# then subscripts and slices are nullable
SELECT p.images[1] AS first_image, p.images[2:3] AS middle, p.related[1] AS first_related
FROM item p
--> { first_image: string | null; middle: string[] | null; first_related: number | null }
--~ middle is never null: a slice of the not-null images past its end is an empty array

--# when an array is measured, searched or converted
--# then all but cardinality() and array_remove() are nullable
SELECT
  cardinality(p.images) AS n,
  array_length(p.images, 1) AS len,
  array_position(p.images, 'cover.png') AS cover_at,
  array_positions(p.related, 1) AS ones,
  array_remove(p.images, 'x') AS without_x,
  array_replace(p.related, 1, 2) AS swapped
FROM item p
--> { n: number; len: number | null; cover_at: number | null; ones: number[] | null; without_x: string[]; swapped: number[] | null }

--# then only string_to_array() over the nullable name is nullable
SELECT array_to_string(p.images, ',') AS joined, string_to_array(c.name, ' ') AS words, string_to_array(c.email, NULL) AS letters, regexp_split_to_array(c.email, '@') AS parts
FROM item p
CROSS JOIN member c
--> { joined: string; words: string[] | null; letters: string[]; parts: string[] }

--# when NULL is the element array_replace() or array_positions() looks for
--# then the result is non-null, since only a NULL array gives NULL
SELECT array_replace(p.images, NULL, '') AS filled, array_positions(p.images, NULL) AS gaps
FROM item p
--> { filled: string[]; gaps: number[] }

--# when an array is shuffled or sampled
--# then the result is nullable only when the array is
SELECT array_shuffle(p.images) AS shuffled, array_sample(p.related, least(2, cardinality(p.related))) AS picked
FROM item p
--> { shuffled: string[]; picked: number[] | null }

--# when arrays are compared with operators, ANY or ALL
--# then only && over the nullable related array is nullable
SELECT p.id, p.images @> ARRAY['cover.png'] AS has_cover, p.related && ARRAY[1, 2] AS near_one, p.images <@ ARRAY['a'] AS subset
FROM item p
--> { id: number; has_cover: boolean; near_one: boolean | null; subset: boolean }

--# then the id filtered by ANY and ALL is a non-null number
SELECT p.id
FROM item p
WHERE p.id = ANY (ARRAY[1, 2, 3]) AND 'x' <> ALL (p.images)
--> { id: number }

--# when an array is trimmed, filled or measured by dimension
--# then trim_array() and array_fill() give non-null arrays
SELECT trim_array(p.images, 1) AS trimmed, array_fill(p.stock, ARRAY[2]) AS filled
FROM item p
WHERE cardinality(p.images) > 0
--> { trimmed: string[]; filled: number[] }

--# then array_dims(), array_upper() and array_ndims() are nullable
SELECT array_dims(l.grid) AS dims, array_upper(l.grid, 1) AS rows, array_ndims(l.grid) AS ndims
FROM item_detail l
--> { dims: string | null; rows: number | null; ndims: number | null }
