--# setup
create table item (
  id int primary key,
  tags text[] not null
);

insert into item values (1, array['a']), (2, array['a', 'b', 'c']);

create function no_rows() returns setof int language sql as 'select 1 where false';

create function two_rows() returns setof int language sql as 'values (1), (2)';

create function next_rank() returns int language sql as 'select 1';

create function next_rank(int) returns setof int language sql as 'select 1 where false';

create function pick(a int) returns int language sql as 'select 1';

create function pick(b int, c text default '') returns setof int language sql as 'select 1 where false';

--# when a scalar subquery calls a set-returning function outside its targets
--# then ORDER BY can leave no row, so the value is nullable
select (select 'ok' order by generate_series(1, 0)) as v
--> { v: 'ok' | null }

--# then DISTINCT ON can leave no row, so the value is nullable
select (select distinct on (generate_series(1, 0)) 'ok') as v
--> { v: 'ok' | null }

--# then a named window can leave no row, so the value is nullable
select (select 'ok' window w as (order by generate_series(1, 0))) as v
--> { v: 'ok' | null }
--> [pg19] !! postgres-error: set-returning functions are not allowed in window definitions

--# then a user function written with its schema can leave no row: nullable
select (select 'ok' order by public.no_rows()) as v
--> { v: 'ok' | null }

--# when ORDER BY calls a function that returns one value
--# then the value is non-null
select (select 'ok' order by next_rank(), random()) as v
--> { v: 'ok' }

--# then the form of that function that returns a set makes the value nullable
select (select 'ok' order by next_rank(1)) as v
--> { v: 'ok' | null }

--# then a call with named arguments can be any form of the function
select (select 'ok' order by pick(b => 1)) as v
--> { v: 'ok' | null }

--# when unnest() runs next to a longer series
--# then a series in ORDER BY pads the elements with a null
select unnest(array['a']) as v order by generate_series(1, 2)
--> { v: 'a' | null }

--# then ORDER BY with the same unnest() adds no rows
select unnest(array['a']) as v order by unnest(array['a'])
--> { v: 'a' }

--# then ORDER BY with a call around the same unnest() adds no rows
select unnest(array['a']) as v order by length(unnest(array['a']))
--> { v: 'a' }

--# then a user function with its schema name pads the elements with a null
select unnest(array['a']) as v, public.two_rows() as n
--> { v: 'a' | null; n: number | null }
--~ n is never null: a user function's body is not read

--# then a user function that returns one value adds no rows
select unnest(array['a']) as v, next_rank() as rank from item order by random()
--> { v: 'a'; rank: number | null }
--~ rank is never null: a user function's body is not read

--# when set-returning calls are grouped
--# then a longer series in GROUP BY pads the grouped elements with a null
select unnest(array['a']) as v, count(*) as n group by generate_series(1, 2), 1
--> { v: 'a' | null; n: string }

--# then two grouped calls of different lengths pad the shorter with a null
select generate_series(1, 2) as n, unnest(i.tags) as tag from item i group by 1, 2
--> { n: number | null; tag: string | null }

--# then one grouped call keeps its elements non-null
select unnest(array['a', 'b']) as v, count(*) as n group by 1
--> { v: 'a' | 'b'; n: string }
