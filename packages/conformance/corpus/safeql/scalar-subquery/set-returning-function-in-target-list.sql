--# setup
create table member (
  id int primary key,
  phone text
);

--# when a scalar subquery selects a set-returning function
--# then unnest() of an empty array is nullable
select (select unnest('{}'::int[])) as nothing
--> { nothing: number | null }

--# then jsonb_array_elements() with LIMIT 1 is typed any
select m.id, (select jsonb_array_elements('[1, 2]'::jsonb) limit 1) as first from member m
--> { id: number; first: any }

--# then a subscripted regexp_matches() is nullable
select m.id, (select (regexp_matches(m.phone, '[0-9]+'))[1]) as digits from member m
--> { id: number; digits: string | null }
