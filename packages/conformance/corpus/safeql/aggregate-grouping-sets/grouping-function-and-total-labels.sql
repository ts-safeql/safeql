--# setup

create type seniority as enum ('junior', 'mid', 'senior', 'principal');
create domain salary as numeric(12, 2) check (value > 0);

create table member (
  team_id int,
  level seniority not null,
  salary salary not null
);

--# when grouping() is applied to ROLLUP or CUBE keys
--# then grouping() of one key is a number
select level, grouping(level) as is_total, count(*) as n from member group by rollup (level)
--> { level: 'junior' | 'mid' | 'senior' | 'principal' | null; is_total: number; n: string }

--# then grouping() of two CUBE keys is a number
select team_id, level, grouping(team_id, level) as mask from member group by cube (team_id, level)
--> { team_id: number | null; level: 'junior' | 'mid' | 'senior' | 'principal' | null; mask: number }

--# when the total row of a ROLLUP gets a text label
--# then the COALESCE label is a string
select coalesce(level::text, 'all') as level, sum(salary) as payroll from member group by rollup (level)
--> { level: string; payroll: string | null }

--# then the CASE label on grouping() is a non-null string
select case when grouping(level) = 1 then 'total' else level::text end as label, count(*) as n from member group by rollup (level)
--> { label: string; n: string }
