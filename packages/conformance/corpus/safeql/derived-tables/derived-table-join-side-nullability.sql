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

--# when a star expands an outer joined derived table
--# then d.* of a right joined derived table is nullable
select d.*, g.full_name from (select member_id, count(*) as stays, sum(stay) as nights from request group by member_id) as d right join member g on g.id = d.member_id
--> { member_id: number | null; stays: string | null; nights: string | null; full_name: string }
