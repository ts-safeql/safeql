--# setup

create type seniority as enum ('junior', 'mid', 'senior', 'principal');
create domain salary as numeric(12, 2) check (value > 0);

create table member (
  team_id int,
  full_name text not null,
  title text,
  level seniority not null,
  hired_on date not null,
  salary salary not null
);

--# when ROLLUP or CUBE groups the rows
--# then ROLLUP makes the level key nullable
select level, count(*) as n, sum(salary) as payroll from member group by rollup (level)
--> { level: 'junior' | 'mid' | 'senior' | 'principal' | null; n: string; payroll: string | null }

--# then CUBE makes both level and title nullable
select level, title, avg(salary) as mean_salary from member group by cube (level, title)
--> { level: 'junior' | 'mid' | 'senior' | 'principal' | null; title: string | null; mean_salary: string | null }

--# then ROLLUP over an expression makes the year nullable
select extract(year from hired_on) as year, count(*) as hires from member group by rollup (extract(year from hired_on))
--> { year: string | null; hires: string }

--# then team_id beside ROLLUP is a number and level is nullable
select team_id, level, count(*) as n from member where team_id is not null group by team_id, rollup (level)
--> { team_id: number; level: 'junior' | 'mid' | 'senior' | 'principal' | null; n: string }

--# then ROLLUP over a parenthesized pair makes both keys nullable
select level, hired_on, count(*) as n from member group by rollup ((level, hired_on))
--> { level: 'junior' | 'mid' | 'senior' | 'principal' | null; hired_on: Date | null; n: string }

--# then GROUP BY DISTINCT over two ROLLUPs makes level and title nullable
select level, title, count(*) as n from member group by distinct rollup (level), rollup (level, title)
--> { level: 'junior' | 'mid' | 'senior' | 'principal' | null; title: string | null; n: string }

--# when GROUPING SETS lists the sets
--# then the empty set makes every key nullable
select team_id, level, hired_on, count(*) as n from member group by grouping sets ((team_id, level), (hired_on), ())
--> { team_id: number | null; level: 'junior' | 'mid' | 'senior' | 'principal' | null; hired_on: Date | null; n: string }

--# then level, in every set, is the plain enum and full_name is nullable
select level, full_name, max(salary) as top from member group by grouping sets ((level), (level, full_name))
--> { level: 'junior' | 'mid' | 'senior' | 'principal'; full_name: string | null; top: string }

--# then a CUBE nested in GROUPING SETS makes level nullable
select level, hired_on, count(*) as n from member group by grouping sets (cube (level), (hired_on))
--> { level: 'junior' | 'mid' | 'senior' | 'principal' | null; hired_on: Date | null; n: string }

--# then level and level::text are both nullable
select level, level::text as label, count(*) as n from member group by grouping sets ((level), ())
--> { level: 'junior' | 'mid' | 'senior' | 'principal' | null; label: string | null; n: string }
