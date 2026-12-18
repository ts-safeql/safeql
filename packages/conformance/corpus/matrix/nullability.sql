--# setup
create table member (id int primary key, first_name text not null);
create table team (id int primary key, name text not null);

insert into member values (-1, 'a');

--# when the expression reads a non-null column
--# then lower() is non-null
SELECT lower(m.first_name) AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: string }

--# then upper() is non-null
SELECT upper(m.first_name) AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: string }

--# then length() is non-null
SELECT length(m.first_name) AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: number }

--# then trim() is non-null
SELECT trim(m.first_name) AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: string }

--# then concat_ws() is non-null
SELECT concat_ws(',', m.first_name) AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: string }

--# then concat() is non-null
SELECT concat(m.first_name) AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: string }

--# then left() is non-null
SELECT left(m.first_name, 1) AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: string }

--# then substr() is non-null
SELECT substr(m.first_name, 1) AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: string }

--# then abs(length()) is non-null
SELECT abs(length(m.first_name)) AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: number }

--# then round(length()) is non-null
SELECT round(length(m.first_name)) AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: number }

--# then LIKE is non-null
SELECT m.first_name LIKE 'a%' AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: boolean }

--# then ILIKE is non-null
SELECT m.first_name ILIKE 'a%' AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: boolean }

--# then SIMILAR TO is non-null
SELECT m.first_name SIMILAR TO 'a' AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: boolean }

--# then NOT over = is non-null
SELECT NOT (m.first_name = 'a') AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: boolean }

--# then AND with a second comparison is non-null
SELECT (m.first_name = 'a' AND m.id > 0) AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: boolean }

--# then OR with a second comparison is non-null
SELECT (m.first_name = 'a' OR m.id > 0) AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: boolean }

--# then || is non-null
SELECT m.first_name || 'a' AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: string }

--# then = is non-null
SELECT m.first_name = 'a' AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: boolean }

--# then IS DISTINCT FROM is non-null
SELECT m.first_name IS DISTINCT FROM 'a' AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: boolean }

--# then coalesce() with a constant fallback is non-null
SELECT coalesce(m.first_name, 'a') AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: string }

--# then CASE that returns the column is non-null
SELECT CASE WHEN true THEN m.first_name ELSE 'a' END AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: string }

--# then a cast to varchar is non-null
SELECT m.first_name::varchar AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: string }

--# then ->> with the column as the key is nullable
SELECT ('{}'::jsonb ->> m.first_name) AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: string | null }

--# then ->> on jsonb_build_object() of the column is nullable
SELECT (jsonb_build_object('k', m.first_name) ->> 'k') AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: string | null }
--~ v is never null: the object always holds k, and first_name is not null

--# then jsonb_build_object() has a non-null value
SELECT jsonb_build_object('k', m.first_name) AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: { k: string } }

--# then ARRAY[] has non-null elements
SELECT ARRAY[m.first_name] AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: string[] }

--# then a scalar subquery is non-null
SELECT (SELECT m.first_name) AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: string }

--# then greatest() with a constant is non-null
SELECT greatest(m.first_name, 'a') AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: string }

--# then md5() is non-null
SELECT md5(m.first_name) AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: string }

--# then strpos() is non-null
SELECT strpos(m.first_name, 'a') AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: number }

--# then ascii() is non-null
SELECT ascii(m.first_name) AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: number }

--# then translate() is non-null
SELECT translate(m.first_name, 'a', 'b') AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: string }

--# then initcap() is non-null
SELECT initcap(m.first_name) AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: string }

--# then chr(length()) is non-null
SELECT chr(length(m.first_name)) AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: string }

--# then count() is non-null
SELECT count(m.first_name) AS v FROM member m LEFT JOIN team t ON t.id = m.id GROUP BY m.id
--> { v: string }

--# then sum(length()) is non-null
SELECT sum(length(m.first_name)) AS v FROM member m LEFT JOIN team t ON t.id = m.id GROUP BY m.id
--> { v: string }

--# then array_agg() has non-null elements
SELECT array_agg(m.first_name) AS v FROM member m LEFT JOIN team t ON t.id = m.id GROUP BY m.id
--> { v: string[] }

--# then jsonb_agg() has non-null elements
SELECT jsonb_agg(m.first_name) AS v FROM member m LEFT JOIN team t ON t.id = m.id GROUP BY m.id
--> { v: string[] }

--# then string_agg() is non-null
SELECT string_agg(m.first_name, ',') AS v FROM member m LEFT JOIN team t ON t.id = m.id GROUP BY m.id
--> { v: string }

--# then max() is non-null
SELECT max(m.first_name) AS v FROM member m LEFT JOIN team t ON t.id = m.id GROUP BY m.id
--> { v: string }

--# then bool_and() is non-null
SELECT bool_and(m.first_name = 'a') AS v FROM member m LEFT JOIN team t ON t.id = m.id GROUP BY m.id
--> { v: boolean }

--# when the expression reads a column from the outer side of a left join
--# then lower() is nullable
SELECT lower(t.name) AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: string | null }

--# then upper() is nullable
SELECT upper(t.name) AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: string | null }

--# then length() is nullable
SELECT length(t.name) AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: number | null }

--# then trim() is nullable
SELECT trim(t.name) AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: string | null }

--# then concat_ws() is non-null
SELECT concat_ws(',', t.name) AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: string }

--# then concat() is non-null
SELECT concat(t.name) AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: string }

--# then left() is nullable
SELECT left(t.name, 1) AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: string | null }

--# then substr() is nullable
SELECT substr(t.name, 1) AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: string | null }

--# then abs(length()) is nullable
SELECT abs(length(t.name)) AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: number | null }

--# then round(length()) is nullable
SELECT round(length(t.name)) AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: number | null }

--# then LIKE is nullable
SELECT t.name LIKE 'a%' AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: boolean | null }

--# then ILIKE is nullable
SELECT t.name ILIKE 'a%' AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: boolean | null }

--# then SIMILAR TO is nullable
SELECT t.name SIMILAR TO 'a' AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: boolean | null }

--# then NOT over = is nullable
SELECT NOT (t.name = 'a') AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: boolean | null }

--# then AND with a second comparison is nullable
SELECT (t.name = 'a' AND m.id > 0) AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: boolean | null }

--# then OR with a second comparison is nullable
SELECT (t.name = 'a' OR m.id > 0) AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: boolean | null }

--# then || is nullable
SELECT t.name || 'a' AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: string | null }

--# then = is nullable
SELECT t.name = 'a' AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: boolean | null }

--# then IS NULL is non-null
SELECT t.name IS NULL AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: boolean }

--# then IS DISTINCT FROM is non-null
SELECT t.name IS DISTINCT FROM 'a' AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: boolean }

--# then coalesce() with a constant fallback is non-null
SELECT coalesce(t.name, 'a') AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: string }

--# then CASE that returns the column is nullable
SELECT CASE WHEN true THEN t.name ELSE 'a' END AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: string | null }

--# then a cast to varchar is nullable
SELECT t.name::varchar AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: string | null }

--# then ->> with the column as the key is nullable
SELECT ('{}'::jsonb ->> t.name) AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: string | null }

--# then ->> on jsonb_build_object() of the column is nullable
SELECT (jsonb_build_object('k', t.name) ->> 'k') AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: string | null }

--# then jsonb_build_object() has a nullable value
SELECT jsonb_build_object('k', t.name) AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: { k: string | null } }

--# then ARRAY[] has nullable elements
SELECT ARRAY[t.name] AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: (string | null)[] }

--# then a scalar subquery is nullable
SELECT (SELECT t.name) AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: string | null }

--# then greatest() with a constant is non-null
SELECT greatest(t.name, 'a') AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: string }

--# then md5() is nullable
SELECT md5(t.name) AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: string | null }

--# then strpos() is nullable
SELECT strpos(t.name, 'a') AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: number | null }

--# then ascii() is nullable
SELECT ascii(t.name) AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: number | null }

--# then translate() is nullable
SELECT translate(t.name, 'a', 'b') AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: string | null }

--# then initcap() is nullable
SELECT initcap(t.name) AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: string | null }

--# then chr(length()) is nullable
SELECT chr(length(t.name)) AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: string | null }

--# then count() is non-null
SELECT count(t.name) AS v FROM member m LEFT JOIN team t ON t.id = m.id GROUP BY m.id
--> { v: string }

--# then sum(length()) is nullable
SELECT sum(length(t.name)) AS v FROM member m LEFT JOIN team t ON t.id = m.id GROUP BY m.id
--> { v: string | null }

--# then array_agg() has nullable elements
SELECT array_agg(t.name) AS v FROM member m LEFT JOIN team t ON t.id = m.id GROUP BY m.id
--> { v: (string | null)[] }

--# then jsonb_agg() has nullable elements
SELECT jsonb_agg(t.name) AS v FROM member m LEFT JOIN team t ON t.id = m.id GROUP BY m.id
--> { v: (string | null)[] }

--# then string_agg() is nullable
SELECT string_agg(t.name, ',') AS v FROM member m LEFT JOIN team t ON t.id = m.id GROUP BY m.id
--> { v: string | null }

--# then max() is nullable
SELECT max(t.name) AS v FROM member m LEFT JOIN team t ON t.id = m.id GROUP BY m.id
--> { v: string | null }

--# then bool_and() is nullable
SELECT bool_and(t.name = 'a') AS v FROM member m LEFT JOIN team t ON t.id = m.id GROUP BY m.id
--> { v: boolean | null }
