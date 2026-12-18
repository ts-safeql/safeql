--# setup
create type item_kind as enum ('single', 'double', 'suite');

create table team (
  id int primary key
);

create table item (
  id int primary key,
  team_id int not null references team (id),
  number text not null,
  kind item_kind not null,
  floor int
);

create table member (
  id int primary key,
  vip boolean not null default false
);

create table request (
  id int primary key,
  item_id int not null references item (id),
  paid numeric(10, 2)
);

--# when a count subquery is divided by another count
--# then dividing by NULLIF() of the count gives a nullable share
select (select count(*) filter (where vip) from member)::numeric / nullif((select count(*) from member), 0) as vip_share
--> { vip_share: string | null }

--# then dividing by GREATEST() of the count gives a non-null string
select h.id, (select count(*) from request b join item r on r.id = b.item_id where r.team_id = h.id)::numeric / greatest((select count(*) from item r where r.team_id = h.id), 1) as rate from team h
--> { id: number; rate: string }

--# when a scalar subquery returns an aggregate other than count()
--# then sum() over a left join is nullable
select h.id, (select sum(b.paid) from item r left join request b on b.item_id = r.id where r.team_id = h.id) as revenue from team h
--> { id: number; revenue: string | null }

--# then bool_and() is nullable
select h.id, (select bool_and(r.floor > 0) from item r where r.team_id = h.id) as all_upstairs from team h
--> { id: number; all_upstairs: boolean | null }

--# then COALESCE of every() and false is a non-null boolean
select h.id, coalesce((select every(r.kind = 'suite') from item r where r.team_id = h.id), false) as all_suites from team h
--> { id: number; all_suites: boolean }

--# then string_agg() with FILTER is nullable
select h.id, (select string_agg(r.number, ',') filter (where r.kind = 'suite') from item r where r.team_id = h.id) as suites from team h
--> { id: number; suites: string | null }

--# then array_agg() of an enum is a nullable enum array
select h.id, (select array_agg(distinct r.kind) from item r where r.team_id = h.id) as kinds from team h
--> { id: number; kinds: ('single' | 'double' | 'suite')[] | null }

--# then mode() of an enum is nullable
select h.id, (select mode() within group (order by r.kind) from item r where r.team_id = h.id) as usual_kind from team h
--> { id: number; usual_kind: 'single' | 'double' | 'suite' | null }

--# when a scalar subquery returns a window count
--# then count(*) OVER () is nullable
select h.id, (select count(*) over () from item r where r.team_id = h.id limit 1) as items from team h
--> { id: number; items: string | null }
