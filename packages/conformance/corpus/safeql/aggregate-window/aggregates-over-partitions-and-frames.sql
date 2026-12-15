--# setup
create type seniority as enum ('junior', 'mid', 'senior', 'principal');
create domain salary as numeric(12, 2) check (value > 0);

create table member (
  id int primary key,
  team_id int,
  full_name text not null,
  level seniority not null,
  hired_on date not null,
  left_on date,
  salary salary not null,
  bonus numeric(10, 2)
);

create table member_log (
  worked_on date not null,
  hours numeric(4, 1) not null
);

--# when a frame excludes ties or the current group
--# then count() is a string and sum() over the other rows is nullable
select id, count(*) over (order by level range between unbounded preceding and current row exclude ties) as n, sum(salary) over (order by level groups between current row and current row exclude group) as others from member
--> { id: number; n: string; others: string | null }
