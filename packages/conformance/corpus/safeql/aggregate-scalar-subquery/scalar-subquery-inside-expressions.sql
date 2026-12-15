--# setup
create type seniority as enum ('junior', 'mid', 'senior', 'principal');
create domain salary as numeric(12, 2) check (value > 0);

create table team (
  id int primary key,
  budget salary
);

create table member (
  id int primary key,
  team_id int references team (id),
  manager_id int references member (id),
  level seniority not null,
  hired_on date not null,
  left_on date,
  salary salary not null
);

create table member_log (
  member_id int not null references member (id),
  worked_on date not null,
  item text,
  primary key (member_id, worked_on)
);

--# when a scalar subquery is used inside an expression
--# then max() of an enum is nullable
select e.id, (select max(r.level) from member r where r.manager_id = e.id) as top_report_level from member e
--> { id: number; top_report_level: 'junior' | 'mid' | 'senior' | 'principal' | null }

--# then CASE on a count subquery is a non-null union of its labels
select e.id, case when (select count(*) from member r where r.manager_id = e.id) > 0 then 'manager' else 'individual' end as role from member e
--> { id: number; role: 'manager' | 'individual' }

--# then GREATEST() of hired_on and a max() subquery is a non-null Date
select e.id, greatest(e.hired_on, (select max(t.worked_on) from member_log t where t.member_id = e.id)) as last_activity from member e
--> { id: number; last_activity: Date }

--# then LEAST() of two nullable dates is nullable
select e.id, least(e.left_on, (select max(t.worked_on) from member_log t where t.member_id = e.id)) as cutoff from member e
--> { id: number; cutoff: Date | null }

--# then a nullable budget minus a coalesced sum() is nullable
select d.id, d.budget - (select coalesce(sum(e.salary), 0) from member e where e.team_id = d.id) as left_over from team d
--> { id: number; left_over: string | null }

--# then ARRAY() filtered on IS NOT NULL has non-null string elements
select e.id, array(select distinct t.item from member_log t where t.member_id = e.id and t.item is not null order by 1) as items from member e
--> { id: number; items: string[] }
