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
--# then the left joined column is nullable
select d.number from (select r.number from team h left join item r on r.team_id = h.id) as d
--> { number: string | null }

--# then a star makes the left joined columns nullable
select * from (select h.name, r.number, r.kind from team h left join item r on r.team_id = h.id) as d
--> { name: string; number: string | null; kind: 'single' | 'double' | 'suite' | null }

--# then an outer WHERE IS NOT NULL makes the column non-null
select d.number from (select r.number from team h left join item r on r.team_id = h.id) as d where d.number is not null
--> { number: string }

--# then a domain column from the LEFT JOIN is nullable
select d.stay from (select b.stay from item r left join request b on b.item_id = r.id) as d
--> { stay: number | null }

--# then a star over nested derived tables gives a nullable floor and kind
select * from (select * from (select h.name, r.floor, r.kind from team h left join item r on r.team_id = h.id) as inner_d) as outer_d
--> { name: string; floor: number | null; kind: 'single' | 'double' | 'suite' | null }

--# then concatenation with a left joined column is nullable
select d.label from (select h.name || ' #' || r.number as label from team h left join item r on r.team_id = h.id) as d
--> { label: string | null }

--# then COALESCE over the left joined column gives a non-null label
select d.label from (select coalesce(r.number, '-') as label from team h left join item r on r.team_id = h.id) as d
--> { label: string }
