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

insert into member_log values ('2026-01-31', 3), ('2026-03-01', 2), ('2026-03-31', 4);

--# when an aggregate runs over a window frame
--# then a running sum() of salary comes back as a string
select id, sum(salary) over (order by hired_on) as running from member
--> { id: number; running: string }

--# then sum() of the nullable bonus is nullable
select id, sum(bonus) over (partition by team_id) as bonuses from member
--> { id: number; bonuses: string | null }

--# then sum() over a frame of preceding rows only is nullable
select id, sum(salary) over (order by hired_on rows between 2 preceding and 1 preceding) as previous_two from member
--> { id: number; previous_two: string | null }

--# then count() over a preceding frame or over () comes back as a string
select id, count(*) over (order by hired_on rows between 2 preceding and 1 preceding) as previous_rows, count(bonus) over () as with_bonus from member
--> { id: number; previous_rows: string; with_bonus: string }

--# then avg() over a partition and salary minus it come back as strings
select id, avg(salary) over (partition by level) as level_mean, salary - avg(salary) over (partition by level) as delta from member
--> { id: number; level_mean: string; delta: string }

--# then max() over a RANGE interval frame comes back as a string
select worked_on, max(hours) over (order by worked_on range between interval '6 days' preceding and current row) as week_max from member_log
--> { worked_on: Date; week_max: string }

--# then sum() over a GROUPS frame comes back as a string
select worked_on, sum(hours) over (order by worked_on groups between 1 preceding and 1 following) as around from member_log
--> { worked_on: Date; around: string }

--# when a RANGE frame's interval offset mixes signs
--# then max() and sum() are nullable, since the frame can leave out the row
select
  worked_on,
  max(hours) over (order by worked_on range between interval '1 month -30 days' preceding and current row) as month_max,
  sum(hours) over (order by worked_on range between current row and interval '1 month -30 days' following) as month_sum
from member_log
--> { worked_on: Date; month_max: string | null; month_sum: string | null }

--# then sum() is nullable when a fraction of a month turns into negative days
select
  sum(hours) over (order by worked_on range between current row and interval '1 year -11.99 months' following) as year_sum
from member_log
--> { year_sum: string | null }

--# when a RANGE frame's offset is a number or a same-sign interval
--# then max() is non-null, since the frame always holds the current row
select
  worked_on,
  max(hours) over (order by worked_on range between interval '1 month 2 days' preceding and current row) as month_max,
  max(hours) over (order by hours range between 2 preceding and 1 following) as near_max
from member_log
--> { worked_on: Date; month_max: string; near_max: string }

--# when a FILTER, array or boolean aggregate runs over a partition
--# then a filtered count() is a string and a filtered sum() is nullable
select id, count(*) filter (where bonus is not null) over (partition by team_id) as with_bonus, sum(salary) filter (where level = 'senior') over (partition by team_id) as senior_pay from member
--> { id: number; with_bonus: string; senior_pay: string | null }

--# then array_agg() comes back as a string array
select id, array_agg(full_name) over (partition by team_id order by hired_on) as so_far from member
--> { id: number; so_far: string[] }

--# then bool_and() of a not-null test comes back as a boolean
select id, bool_and(left_on is null) over (partition by team_id) as all_active from member
--> { id: number; all_active: boolean }

--# then every() of a test on the nullable bonus is nullable
select id, every(bonus > 0) over (partition by team_id) as all_bonus from member
--> { id: number; all_bonus: boolean | null }

--# when a frame excludes ties or the current group
--# then count() is a string and sum() over the other rows is nullable
select id, count(*) over (order by level range between unbounded preceding and current row exclude ties) as n, sum(salary) over (order by level groups between current row and current row exclude group) as others from member
--> { id: number; n: string; others: string | null }
