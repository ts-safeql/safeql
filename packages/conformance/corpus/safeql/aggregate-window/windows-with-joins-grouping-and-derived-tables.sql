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
  hired_on date not null,
  salary salary not null
);

create table member_log (
  member_id int not null references member (id),
  worked_on date not null,
  hours numeric(4, 1) not null
);

insert into team values (-1, 'no members');

--# when a window function runs over a join or a grouped query
--# then first_value() of a left joined column is nullable
select d.id, e.id as member_id, row_number() over (partition by d.id order by e.hired_on) as rn, first_value(e.full_name) over (partition by d.id order by e.hired_on) as first_hire, count(e.id) over (partition by d.id) as staff from team d left join member e on e.team_id = d.id
--> { id: number; member_id: number | null; rn: string; first_hire: string | null; staff: string }

--# then a window over count(*) per group comes back as a string
select level, count(*) as n, sum(count(*)) over () as total, rank() over (order by count(*) desc) as place from member group by level
--> { level: 'junior' | 'mid' | 'senior' | 'principal'; n: string; total: string; place: string }

--# then rank() over a ROLLUP sum is a string, level and payroll are nullable
select level, sum(salary) as payroll, rank() over (order by sum(salary)) as place from member group by rollup (level)
--> { level: 'junior' | 'mid' | 'senior' | 'principal' | null; payroll: string | null; place: string }

--# when a window result is read from a derived table
--# then full_name comes back as a string after a filter on row_number()
select id, full_name from (select id, full_name, row_number() over (partition by team_id order by salary desc) as rn from member) as ranked where rn = 1
--> { id: number; full_name: string }

--# then COALESCE over a lag() date gap comes back as a number
select id, coalesce(gap, 0) as gap from (select id, hired_on - lag(hired_on) over (order by hired_on) as gap from member) as h
--> { id: number; gap: number }

--# when a window extends a named window
--# then sum() and count() over the named window come back as strings
select id, sum(salary) over (w order by hired_on) as running, count(*) over w as size from member window w as (partition by team_id)
--> { id: number; running: string; size: string }

--# when a window function sits in a scalar subquery or beside DISTINCT ON
--# then max() of row_number() in a scalar subquery is nullable
select d.id, (select max(rn) from (select row_number() over () as rn from member e where e.team_id = d.id) as r) as staff from team d
--> { id: number; staff: string | null }

--# then rank() beside DISTINCT ON comes back as a string
select distinct on (team_id) team_id, full_name, rank() over (partition by team_id order by salary desc) as r from member order by team_id, salary desc
--> { team_id: number | null; full_name: string; r: string }

--# when a derived table runs a window over a left join
--# then a running sum() of left joined hours is nullable
select t.member_id, sum(t.hours) over (partition by t.member_id order by t.worked_on) as cumulative from (select e.id as member_id, ts.worked_on, ts.hours from member e left join member_log ts on ts.member_id = e.id) as t
--> { member_id: number; cumulative: string | null }

--# then the joined name is nullable after a filter on row_number()
SELECT d.name, d.rn FROM (SELECT t.name, row_number() OVER (ORDER BY m.id) AS rn FROM member m LEFT JOIN team t ON t.id = m.team_id) AS d WHERE d.rn = 1
--> { name: string | null; rn: string }

--# when a window function sits in a CASE arm that tests its argument
--# then first_value() of a left joined column is nullable
SELECT d.id, CASE WHEN e.full_name IS NOT NULL THEN first_value(e.full_name) OVER (ORDER BY d.id) ELSE '' END AS first_hire FROM team d LEFT JOIN member e ON e.team_id = d.id
--> { id: number; first_hire: string | null }

--# then lag() of a ROLLUP key under grouping() = 0 is nullable
SELECT level, CASE WHEN grouping(level) = 0 THEN lag(level, 1, 'junior') OVER (ORDER BY level NULLS FIRST) ELSE 'junior' END AS previous FROM member GROUP BY ROLLUP (level)
--> { level: 'junior' | 'mid' | 'senior' | 'principal' | null; previous: 'junior' | 'mid' | 'senior' | 'principal' | null }
