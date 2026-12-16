--# setup
create type item_kind as enum ('single', 'double', 'suite');

create table team (
  id int primary key,
  city text not null
);

create table item (
  id int primary key,
  team_id int not null references team (id),
  kind item_kind not null
);

create table member (
  id int primary key,
  vip boolean not null
);

create table request (
  item_id int not null references item (id),
  member_id int references member (id)
);

--# when a derived table groups an outer join by ROLLUP or CUBE
--# then the ROLLUP keys are nullable and count() is a string
select d.city, d.kind, d.n from (select h.city, r.kind, count(r.id) as n from team h left join item r on r.team_id = h.id group by rollup (h.city, r.kind)) as d
--> { city: string | null; kind: 'single' | 'double' | 'suite' | null; n: string }

--# then the CUBE keys are nullable and grouping() is a number
select d.city, d.vip, d.g, d.members from (select h.city, g.vip, grouping(h.city, g.vip) as g, count(distinct g.id) as members from request b join item r on r.id = b.item_id join team h on h.id = r.team_id left join member g on g.id = b.member_id group by cube (h.city, g.vip)) as d
--> { city: string | null; vip: boolean | null; g: number; members: string }
