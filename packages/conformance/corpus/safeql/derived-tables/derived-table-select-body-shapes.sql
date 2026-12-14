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
  kind item_kind not null
);

create table member (
  phone text
);

create table request (
  id int primary key,
  item_id int not null references item (id),
  check_in date not null,
  stay nights not null,
  cancelled_at timestamptz
);

--# when a derived table selects table columns
--# then a star over the body gives a nullable stars
select * from (select id, name, stars from team) as h
--> { id: number; name: string; stars: number | null }

--# then a domain over int is a non-null number
select d.stay from (select stay from request) as d
--> { stay: number }

--# then a star over a join with a renamed second id gives id and item_id
select d.* from (select h.id, r.id as item_id, h.name from team h join item r on r.team_id = h.id) as d
--> { id: number; item_id: number; name: string }

--# when a derived table body adds a clause
--# then a DISTINCT body gives a non-null city
select d.city from (select distinct city from team) as d
--> { city: string }

--# then a body with ORDER BY and LIMIT gives a non-null id
select d.id from (select id from request order by check_in desc limit 10) as d
--> { id: number }

--# then a DISTINCT ON body gives a non-null item_id and check_in
select d.item_id, d.check_in from (select distinct on (item_id) item_id, check_in from request order by item_id, check_in desc) as d
--> { item_id: number; check_in: Date }

--# when a derived table is a VALUES list
--# then a NULL row makes the VALUES column nullable
select v.n from (values (1), (null)) as v (n)
--> { n: number | null }

--# when a derived table body computes a column
--# then a nullif() column is nullable
select d.stars from (select nullif(stars, 0) as stars from team) as d
--> { stars: number | null }

--# then a cast parameter column is nullable
select d.since from (select $1::date as since) as d
--> { since: Date | null }
