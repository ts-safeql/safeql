--# setup
create type item_kind as enum ('single', 'double', 'suite');
create domain nights as int check (value > 0);

create table team (
  id int primary key,
  name text not null,
  city text not null,
  stars smallint
);

create table item (
  id int primary key,
  team_id int not null references team (id),
  number text not null,
  kind item_kind not null,
  nightly_rate numeric(8, 2) not null
);

create table member (
  id int primary key,
  full_name text not null
);

create table request (
  item_id int not null references item (id),
  member_id int references member (id),
  stay nights not null
);

--# when a derived table is inner, outer or cross joined
--# then SELECT * has nullable columns from the left joined derived table
select * from team h left join (select team_id, count(*) as items from item group by team_id) as rc on rc.team_id = h.id
--> { id: number; name: string; city: string; stars: number | null; team_id: number | null; items: string | null }

--# then rc.* of a left joined derived table is nullable
select h.id, rc.* from team h left join (select team_id, count(*) as items, max(nightly_rate) as top_rate from item group by team_id) as rc on rc.team_id = h.id
--> { id: number; team_id: number | null; items: string | null; top_rate: string | null }

--# then COALESCE of the left joined count comes back as a string
select h.id, coalesce(rc.items, 0) as items from team h left join (select team_id, count(*) as items from item group by team_id) as rc on rc.team_id = h.id
--> { id: number; items: string }

--# then the inner joined count and max() come back as strings
select h.name, rc.items, rc.top_rate from team h join (select team_id, count(*) as items, max(nightly_rate) as top_rate from item group by team_id) as rc on rc.team_id = h.id
--> { name: string; items: string; top_rate: string }

--# then sum() from a left joined derived table is nullable
select a.full_name, b.nights from (select id, full_name from member) as a left join (select member_id, sum(stay) as nights from request group by member_id) as b on b.member_id = a.id
--> { full_name: string; nights: string | null }

--# then the columns from both sides of a full join are nullable
select a.city, b.city as member_city from (select distinct city from team) as a full join (select 'Oslo'::text as city) as b on b.city = a.city
--> { city: string | null; member_city: 'Oslo' | null }

--# then array_agg() from a left joined derived table is nullable
select h.name, d.numbers from team h left join (select team_id, array_agg(number order by number) as numbers from item group by team_id) as d on d.team_id = h.id
--> { name: string; numbers: string[] | null }

--# then a cross joined count comes back as a string
select h.name, t.total_items from team h cross join (select count(*) as total_items from item) as t
--> { name: string; total_items: string }

--# then a cross joined max() is nullable
select h.name, t.top from team h cross join (select max(nightly_rate) as top from item) as t
--> { name: string; top: string | null }

--# then jsonb_build_object() from a left joined derived table is nullable
select h.id, d.summary from team h left join (select team_id, jsonb_build_object('items', count(*), 'top', max(nightly_rate)) as summary from item group by team_id) as d on d.team_id = h.id
--> { id: number; summary: { items: number; top: number } | null }

--# when a star expands an outer joined derived table
--# then d.* of a right joined derived table is nullable
select d.*, g.full_name from (select member_id, count(*) as stays, sum(stay) as nights from request group by member_id) as d right join member g on g.id = d.member_id
--> { member_id: number | null; stays: string | null; nights: string | null; full_name: string }

--# then every column of a full join of derived tables is nullable
select * from (select item_id, count(*) as stays from request group by item_id) as a full join (select id as item_id2, kind from item) as b on b.item_id2 = a.item_id
--> { item_id: number | null; stays: string | null; item_id2: number | null; kind: 'single' | 'double' | 'suite' | null }
--~ item_id2 is never null: request.item_id is a not-null foreign key to item
--~ kind is never null: request.item_id is a not-null foreign key to item

--# then d.* with literal columns of a left joined derived table is nullable
select d.* from member g left join (select 1 as one, 'x' as tag, b.member_id from request b) as d on d.member_id = g.id
--> { one: number | null; tag: 'x' | null; member_id: number | null }
