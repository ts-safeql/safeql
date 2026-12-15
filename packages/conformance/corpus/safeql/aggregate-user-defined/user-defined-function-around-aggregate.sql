--# setup

create domain quantity as int not null check (value >= 0);

create table item_stock (
  team_id int not null,
  item_id int not null,
  on_hand quantity
);

create function half(x numeric) returns numeric
  language sql immutable
  as 'select x / 2';

--# when a user-defined function sits inside or around an aggregate
--# then sum() of half() is nullable per group
select item_id, sum(half(on_hand)) as half_units from item_stock group by item_id
--> { item_id: number; half_units: string | null }
--~ half_units is never null: the quantity domain rejects NULL, and each group has a row

--# then half() of sum() is nullable per group
select team_id, half(sum(on_hand)) as half_total from item_stock group by team_id
--> { team_id: number; half_total: string | null }
--~ half_total is never null: the quantity domain rejects NULL, and each group has a row
