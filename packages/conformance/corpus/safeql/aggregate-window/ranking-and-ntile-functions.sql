--# setup
create type seniority as enum ('junior', 'mid', 'senior', 'principal');
create domain salary as numeric(12, 2) check (value > 0);

create table member (
  id int primary key,
  team_id int,
  level seniority not null,
  hired_on date not null,
  salary salary not null
);

--# when a ranking function or ntile() runs over a window
--# then row_number(), rank() and dense_rank() come back as strings
select id, row_number() over (order by hired_on) as rn, rank() over (order by level) as r, dense_rank() over (partition by team_id order by salary desc) as dr from member
--> { id: number; rn: string; r: string; dr: string }
