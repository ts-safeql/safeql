--# setup

create type seniority as enum ('junior', 'mid', 'senior', 'principal');
create domain salary as numeric(12, 2) check (value > 0);

create table member (
  team_id int,
  level seniority not null,
  salary salary not null
);

--# when grouping() is applied to ROLLUP or CUBE keys
--# then grouping() of two CUBE keys is a number
select team_id, level, grouping(team_id, level) as mask from member group by cube (team_id, level)
--> { team_id: number | null; level: 'junior' | 'mid' | 'senior' | 'principal' | null; mask: number }
