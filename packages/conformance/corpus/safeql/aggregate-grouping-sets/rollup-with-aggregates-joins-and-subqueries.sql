--# setup

create type seniority as enum ('junior', 'mid', 'senior', 'principal');
create domain salary as numeric(12, 2) check (value > 0);

create table team (
  id int primary key,
  name text not null
);

create table member (
  id int primary key,
  team_id int references team (id),
  full_name text not null,
  level seniority not null,
  salary salary not null
);

--# when ROLLUP is combined with aggregates, joins or subqueries
--# then sum(), array_agg() and string_agg() are nullable
select level, sum(salary) as payroll, array_agg(id) as ids, string_agg(full_name, ',') as names from member group by rollup (level)
--> { level: 'junior' | 'mid' | 'senior' | 'principal' | null; payroll: string | null; ids: number[] | null; names: string | null }

--# then name and sum() are nullable and count() is a string
select d.name, count(e.id) as staff, sum(e.salary) as payroll from team d left join member e on e.team_id = d.id group by rollup (d.name)
--> { name: string | null; staff: string; payroll: string | null }

--# then a ROLLUP count in a scalar subquery is nullable
select d.id, (select count(*) from member e where e.team_id = d.id group by rollup (e.level) limit 1) as n from team d
--> { id: number; n: string | null }
--~ n is never null: ROLLUP gives its grand total row even over no member rows
