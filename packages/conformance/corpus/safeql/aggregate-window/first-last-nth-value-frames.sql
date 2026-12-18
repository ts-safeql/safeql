--# setup
create type seniority as enum ('junior', 'mid', 'senior', 'principal');
create domain salary as numeric(12, 2) check (value > 0);

create table member (
  id int primary key,
  team_id int,
  full_name text not null,
  level seniority not null,
  hired_on date not null,
  salary salary not null
);

--# when first_value(), last_value() or nth_value() reads a window frame
--# then first_value() over the default frame comes back as a string
select id, first_value(full_name) over (partition by team_id order by hired_on) as first_hire from member
--> { id: number; first_hire: string }

--# then last_value() over the whole partition comes back as a string
select id, last_value(salary) over (partition by level order by salary rows between unbounded preceding and unbounded following) as top from member
--> { id: number; top: string }

--# then first_value() over a frame after the current row is nullable
select id, first_value(full_name) over (order by hired_on rows between 1 following and 3 following) as next_hire from member
--> { id: number; next_hire: string | null }

--# then first_value() over a frame excluding the current row is nullable
select id, first_value(salary) over (partition by team_id order by hired_on rows between unbounded preceding and unbounded following exclude current row) as first_teammate from member
--> { id: number; first_teammate: string | null }

--# then nth_value() of the second row is nullable
select id, nth_value(full_name, 2) over (partition by team_id order by hired_on) as second_hire from member
--> { id: number; second_hire: string | null }
