--# setup

create domain quantity as int not null check (value >= 0);
create domain weight_kg as numeric(8, 3) check (value > 0);

create table team (
  code text not null,
  region text
);

create table item (
  id int primary key,
  weight weight_kg
);

create table item_stock (
  team_id int not null,
  item_id int not null references item (id),
  on_hand quantity
);

--# when an aggregate reads or produces a domain value
--# then sum() and min() of the quantity domain are nullable per group
select team_id, sum(on_hand) as units, min(on_hand) as lowest from item_stock group by team_id
--> { team_id: number; units: string | null; lowest: number | null }
--~ units is never null: the quantity domain rejects NULL, and each group has a row
--~ lowest is never null: the quantity domain rejects NULL, and each group has a row

--# then avg() of a nullable domain is nullable per group
select s.team_id, avg(i.weight) as mean_weight from item_stock s join item i on i.id = s.item_id group by s.team_id
--> { team_id: number; mean_weight: string | null }

--# then sum() cast to the not-null quantity domain is non-null
select sum(on_hand)::int::quantity as units from item_stock
--> { units: number }
--~ runtime error: domain quantity does not allow null values (23502)

--# then count() per group cast to the quantity domain is non-null
select team_id, count(*)::int::quantity as lines from item_stock group by team_id
--> { team_id: number; lines: number }

--# then max() cast to weight_kg in a derived table is nullable
select d.w from (select max(weight)::weight_kg as w from item) as d
--> { w: string | null }

--# when an aggregate reads a row value
--# then count() of a ROW() and of a whole row is a non-null string
select count(row(code, region)) as n, count(w) as whole from team w
--> { n: string; whole: string }

--# then array_agg() of a ROW() per group is a non-null string
select team_id, array_agg(row(item_id, on_hand)) as lines from item_stock group by team_id
--> { team_id: number; lines: string }

--# when a domain column is cast to text inside string_agg()
--# then string_agg() is nullable per group
select team_id, string_agg(on_hand::text, ',' order by item_id) as counts from item_stock group by team_id
--> { team_id: number; counts: string | null }
--~ counts is never null: the quantity domain rejects NULL, and each group has a row
