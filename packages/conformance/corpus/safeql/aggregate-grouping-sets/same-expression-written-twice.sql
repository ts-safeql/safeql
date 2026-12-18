--# setup

create table ticket (
  id int primary key,
  dept int,
  owner int not null
);

create table archive (
  dept int
);

insert into ticket values (1, 7, 3), (2, null, 4);

--# when a target and GROUP BY write the same column with and without its table
--# then COALESCE() of the bare column is nullable under ROLLUP
select coalesce(dept, 0) as dept, count(*) as n from ticket group by rollup (coalesce(ticket.dept, 0))
--> { dept: number | null; n: string }

--# then COALESCE() of the qualified column is nullable under ROLLUP
select coalesce(t.dept, 0) as dept from ticket t group by rollup (coalesce(dept, 0))
--> { dept: number | null }

--# when the grouped expression holds a list of values
--# then IN is nullable under ROLLUP
select coalesce(dept in (7, 8), false) as known, count(*) as n from ticket group by rollup (coalesce(dept in (7, 8), false))
--> { known: boolean | null; n: string }

--# then ARRAY[] is nullable under ROLLUP
select coalesce(dept = any (array[7, 8]), false) as known from ticket group by rollup (coalesce(dept = any (array[7, 8]), false))
--> { known: boolean | null }

--# then IN with a subquery is nullable under ROLLUP
select coalesce(dept in (select 7), false) as known from ticket group by rollup (coalesce(ticket.dept in (select 7), false))
--> { known: boolean | null }

--# when GROUP BY writes the same expression with a cast or another spelling
--# then a cast to the column's own type is nullable under ROLLUP
select coalesce(dept, 0) as dept from ticket group by rollup (coalesce(dept::int, 0))
--> { dept: number | null }

--# then a number in quotes is nullable under CUBE
select coalesce(dept, 0) as dept from ticket group by cube (coalesce(dept, '0'))
--> { dept: number | null }

--# then a number in quotes with a leading zero is nullable under ROLLUP
select coalesce(dept, 0) as dept from ticket group by rollup (coalesce(dept, '00'))
--> { dept: number | null }

--# then the alias of the table's only column is nullable under ROLLUP
select coalesce(u, 0) as n from unnest(array[1, 2]) as u (x) group by rollup (coalesce(x, '0'))
--> { n: number | null }

--# then a subquery that reads the column is nullable under ROLLUP
select coalesce((select ticket.dept), 0) as dept from ticket group by rollup (coalesce((select dept), 0))
--> { dept: number | null }

--# then the name PostgreSQL gives the column is nullable under ROLLUP
select coalesce(dept, 0) from ticket group by rollup (coalesce)
--> { coalesce: number | null }

--# then a function with its schema name is nullable under ROLLUP
select concat(dept) as name from ticket group by rollup (pg_catalog.concat(dept))
--> { name: string | null }

--# when a subquery in the target reads another table's column of the same name
--# then it is nullable, as it may be the grouped subquery
select coalesce((select dept from archive limit 1), 0) as first, count(*) as n from ticket group by rollup (coalesce((select ticket.dept from archive limit 1), 0))
--> { first: number | null; n: string }
--~ first is never null: the engine does not tell the two columns apart inside a subquery

--# when GROUP BY holds the position of a starred column next to ROLLUP
--# then COALESCE() of the column that ROLLUP groups is nullable
select a.*, coalesce(t.owner, 0) as owner from archive a cross join ticket t group by 1, rollup (coalesce(t.owner, 0))
--> { dept: number | null; owner: number | null }

--# when a constant is selected next to another constant in ROLLUP
--# then only the grouped one is nullable
select 1 as first, 2 as second, count(*) as n from ticket group by rollup (first)
--> { first: number | null; second: number; n: string }

--# when GROUP BY holds the column itself next to ROLLUP
--# then COALESCE() with another value than the grouped one is not null
select coalesce(dept, 1) as value from ticket group by dept, rollup (coalesce(dept, 0))
--> { value: number }
