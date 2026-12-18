--# setup
create domain salary as numeric(12, 2) check (value > 0);

create table team (
  id int primary key,
  parent_id int references team (id)
);

create table member (
  id int primary key,
  team_id int references team (id),
  manager_id int references member (id),
  salary salary not null
);

create table member_log (
  member_id int not null references member (id)
);

--# when a scalar subquery sits in or around a window function
--# then rank() partitioned by a lookup subquery is a non-null string
select e.id, rank() over (partition by (select d.parent_id from team d where d.id = e.team_id) order by e.salary) as r from member e
--> { id: number; r: string }

--# then sum() OVER of a count subquery is a non-null string
select e.id, sum((select count(*) from member_log t where t.member_id = e.id)) over (partition by e.team_id) as dept_entries from member e
--> { id: number; dept_entries: string }

--# then sum() OVER inside a lookup subquery is nullable
select e.id, (select sum(x.salary) over () from member x where x.id = e.manager_id) as manager_total from member e
--> { id: number; manager_total: string | null }
