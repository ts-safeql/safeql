--# setup
create table item (
  id int primary key,
  tags text[] not null
);

insert into item values (1, array['a']);

create function next_rank() returns int language sql as 'select 1';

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

--# when ORDER BY calls a function that returns one value
--# then the value is non-null
select (select 'ok' order by next_rank(), random()) as v
--> { v: 'ok' }

--# when unnest() runs next to a longer series
--# then a series in ORDER BY pads the elements with a null
select unnest(array['a']) as v order by generate_series(1, 2)
--> { v: 'a' | null }

--# then ORDER BY with the same unnest() adds no rows
select unnest(array['a']) as v order by unnest(array['a'])
--> { v: 'a' }

--# then a user function that returns one value adds no rows
select unnest(array['a']) as v, next_rank() as rank from item order by random()
--> { v: 'a'; rank: number | null }
--~ rank is never null: a user function's body is not read
