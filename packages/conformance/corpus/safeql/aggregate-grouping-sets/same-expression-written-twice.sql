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

--# when a subquery in the target reads another table's column of the same name
--# then it is not taken for the grouped subquery
select coalesce((select dept from archive limit 1), 0) as first, count(*) as n from ticket group by rollup (coalesce((select ticket.dept from archive limit 1), 0))
--> { first: number; n: string }
