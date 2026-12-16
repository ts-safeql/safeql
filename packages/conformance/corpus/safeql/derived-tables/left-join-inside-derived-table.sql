--# setup
create type seniority as enum ('junior', 'mid', 'senior', 'principal');

create table team (
  id int primary key
);

create table member (
  id int primary key,
  team_id int references team (id),
  manager_id int references member (id),
  full_name text not null,
  level seniority not null
);

create table member_log (
  member_id int not null references member (id),
  hours numeric(4, 1) not null
);

--# when a derived table holds a left join
--# then the columns from the joined side are nullable
select d.manager_name, d.manager_level from (select m.full_name as manager_name, m.level as manager_level from member e left join member m on m.id = e.manager_id) as d
--> { manager_name: string | null; manager_level: 'junior' | 'mid' | 'senior' | 'principal' | null }

--# then grouping by the joined level makes the key nullable
select d.manager_level, count(*) as n from (select m.level as manager_level from member e left join member m on m.id = e.manager_id) as d group by d.manager_level
--> { manager_level: 'junior' | 'mid' | 'senior' | 'principal' | null; n: string }

--# then the joined name is nullable when the outer query inner joins it
select d.full_name, t.hours from (select e.id, e.full_name from team dep left join member e on e.team_id = dep.id) as d join member_log t on t.member_id = d.id
--> { full_name: string | null; hours: string }
--~ full_name is never null: the inner join on d.id drops the rows where the left join found no member
