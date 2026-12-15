--# setup
CREATE TYPE mood AS ENUM ('calm', 'busy');

--# when a built-in array function is given an array with a NULL element
--# then the elements of the array it returns are nullable
SELECT
  array_remove(ARRAY[NULL::int, 1], 1) AS removed,
  trim_array(ARRAY[NULL::int, 1], 1) AS trimmed,
  array_shuffle(ARRAY[NULL::int]) AS shuffled,
  array_sample(ARRAY[NULL::int], 1) AS sampled,
  array_larger(ARRAY[NULL::int], ARRAY[1]) AS larger
--> { removed: (number | null)[]; trimmed: (number | null)[]; shuffled: (number | null)[] | null; sampled: (number | null)[] | null; larger: (number | null)[] | null }
--~ shuffled is never null: the function is strict and its array is not null
--~ sampled is never null: the function is strict and its arguments are not null
--~ larger is never null: the function is strict and its arrays are not null

--# when a built-in array function is given arrays without NULL elements
--# then the elements of the array it returns cannot be NULL
SELECT
  array_remove(ARRAY[2, 1], 1) AS removed,
  trim_array(ARRAY[2, 1], 1) AS trimmed,
  array_shuffle(ARRAY[1]) AS shuffled,
  array_sample(ARRAY[1], 1) AS sampled,
  array_larger(ARRAY[2], ARRAY[1]) AS larger,
  array_smaller(ARRAY[2], ARRAY[1]) AS smaller
--> { removed: number[]; trimmed: number[]; shuffled: number[] | null; sampled: number[] | null; larger: number[] | null; smaller: number[] | null }
--~ shuffled is never null: the function is strict and its array is not null
--~ sampled is never null: the function is strict and its arguments are not null
--~ larger is never null: the function is strict and its arrays are not null
--~ smaller is never null: the function is strict and its arrays are not null

--# when array_replace() or array_fill() is given a NULL value
--# then the elements of the array it returns are nullable
SELECT array_replace(ARRAY[1], 1, NULL) AS replaced, array_fill(NULL::int, ARRAY[2]) AS filled
--> { replaced: (number | null)[] | null; filled: (number | null)[] }
--~ replaced is never null: the array is not null

--# when array_replace() or array_fill() is given a non-null value
--# then the elements of the array it returns cannot be NULL
SELECT array_replace(ARRAY[1], 1, 2) AS replaced, array_fill(1, ARRAY[2]) AS filled
--> { replaced: number[] | null; filled: number[] }
--~ replaced is never null: the array is not null

--# when a regular expression group matches nothing
--# then regexp_match() and regexp_matches() give nullable elements
SELECT regexp_match('a', '(b)?') AS matched, regexp_matches('ab', '(a)(c)?') AS matches
--> { matched: (string | null)[] | null; matches: (string | null)[] | null }
--~ matched is never null: the pattern matches the string
--~ matches is never null: the pattern matches the string

--# when string_to_array() is given a string that stands for NULL
--# then the elements are nullable
SELECT string_to_array('a,', ',', '') AS parts
--> { parts: (string | null)[] | null }
--~ parts is never null: the string is not null

--# when a built-in array function never puts NULL in its array
--# then its elements cannot be NULL
SELECT
  string_to_array('a,b', ',') AS parts,
  regexp_split_to_array('a b', ' ') AS words,
  array_positions(ARRAY[1, NULL, 1], 1) AS places,
  enum_range(NULL::mood) AS moods,
  current_schemas(true) AS schemas,
  parse_ident('a.b') AS names,
  tsvector_to_array(to_tsvector('simple', 'a b')) AS lexemes,
  ts_lexize('simple', 'a') AS lexized,
  xpath('/a/text()', '<a>x</a>') AS nodes,
  pg_blocking_pids(pg_backend_pid()) AS blockers,
  pg_safe_snapshot_blocking_pids(pg_backend_pid()) AS waiting_on
--> { parts: string[] | null; words: string[]; places: number[] | null; moods: ('calm' | 'busy')[] | null; schemas: string[] | null; names: string[] | null; lexemes: string[] | null; lexized: string[] | null; nodes: string[] | null; blockers: number[] | null; waiting_on: number[] | null }
--~ parts is never null: the function is strict and its arguments are not null
--~ places is never null: the function is strict and its arguments are not null
--~ moods is never null: the function is strict and its arguments are not null
--~ schemas is never null: the function is strict and its arguments are not null
--~ names is never null: the function is strict and its arguments are not null
--~ lexemes is never null: the function is strict and its arguments are not null
--~ lexized is never null: the dictionary knows the word
--~ nodes is never null: the function is strict and its arguments are not null
--~ blockers is never null: the function is strict and its argument is not null
--~ waiting_on is never null: the function is strict and its argument is not null

--# when a built-in array function is a FROM item
--# then its elements follow the same rules
SELECT m, r FROM regexp_matches('ab', '(a)(c)?') AS m, regexp_match('a', '(b)?') AS r
--> { m: (string | null)[] | null; r: (string | null)[] | null }
--~ m is never null: regexp_matches() returns one array per match
--~ r is never null: the pattern matches the string

--# when percentile_cont() or percentile_disc() takes a NULL fraction
--# then the result for that fraction is a NULL element
SELECT
  percentile_cont(ARRAY[0.5, NULL]) WITHIN GROUP (ORDER BY x) AS middle,
  percentile_disc(ARRAY[0.5]) WITHIN GROUP (ORDER BY x) AS picked
FROM (VALUES (1), (2)) AS v (x)
--> { middle: (number | null)[]; picked: number[] }

--# when percentile_disc() or mode() picks one of the arrays it sorts
--# then the elements are those of the sorted arrays
SELECT
  percentile_disc(0.5) WITHIN GROUP (ORDER BY a) AS middle,
  mode() WITHIN GROUP (ORDER BY b) AS usual
FROM (VALUES (ARRAY[1, NULL]::int[], ARRAY[1])) AS v (a, b)
--> { middle: (number | null)[]; usual: number[] }
