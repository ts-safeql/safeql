--# setup
create table team (
  id int primary key,
  city text not null,
  stars smallint
);

create table item (
  id int primary key,
  team_id int not null references team (id),
  number text not null,
  nightly_rate numeric(8, 2) not null
);

create table request (
  id int primary key
);

--# when an aggregate runs inside or over a derived table
--# then count() without GROUP BY is a string and max() is nullable
select t.n, t.top from (select count(*) as n, max(nightly_rate) as top from item) as t
--> { n: string; top: string | null }

--# then count() over nested derived tables comes back as a string
select z.city, z.teams from (select y.city, count(*) as teams from (select city from team where stars >= 4) as y group by y.city) as z
--> { city: string; teams: string }

--# then sum() over a derived left join is nullable
select d.team_id, count(d.item_id) as items, sum(d.nightly_rate) as total_rate from (select h.id as team_id, r.id as item_id, r.nightly_rate from team h left join item r on r.team_id = h.id) as d group by d.team_id
--> { team_id: number; items: string; total_rate: string | null }

--# then avg() and max() over a derived count are nullable
select avg(n) as avg_items, max(n) as max_items from (select team_id, count(*) as n from item group by team_id) as per_team
--> { avg_items: string | null; max_items: string | null }

--# then the city from the left table of a derived left join is a string
select d.city, count(d.item_id) as items from (select h.city, r.id as item_id from team h left join item r on r.team_id = h.id) as d group by d.city
--> { city: string; items: string }

--# then team_id comes back as a number under a WHERE on the derived count
select d.team_id from (select team_id, count(*) as n from item group by team_id) as d where d.n > 3
--> { team_id: number }

--# then a derived count with only HAVING comes back as a string
select d.n from (select count(*) as n from request having count(*) > 0) as d
--> { n: string }

--# then count() over a derived left join without GROUP BY is a string
select count(*) as n, count(d.number) as numbered from (select r.number from team h left join item r on r.team_id = h.id) as d
--> { n: string; numbered: string }
