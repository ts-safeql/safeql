--# setup
create type item_kind as enum ('single', 'double', 'suite');
create domain nights as int check (value > 0);

create table team (
  id int primary key,
  name text not null
);

create table item (
  id int primary key,
  team_id int not null references team (id),
  number text not null,
  kind item_kind not null,
  floor int
);

create table request (
  item_id int not null references item (id),
  stay nights not null
);

--# when a derived table wraps a LEFT JOIN
--# then a star makes the left joined columns nullable
select * from (select h.name, r.number, r.kind from team h left join item r on r.team_id = h.id) as d
--> { name: string; number: string | null; kind: 'single' | 'double' | 'suite' | null }
