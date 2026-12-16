--# setup
create table member (
  id int generated always as identity primary key,
  email text,
  display_name text
);

create table item (
  id serial primary key,
  price numeric(10, 2) not null
);

create table item_stock (
  item_id int not null,
  team text not null,
  on_hand int,
  primary key (item_id, team)
);

create table item_change (
  item_id int not null,
  new_price numeric(10, 2) not null,
  changed_at timestamptz not null default now()
);

create table item_stock_count (
  item_id int not null,
  team text not null,
  counted int,
  primary key (item_id, team)
);

--# when MERGE has no RETURNING clause
--# then an update-or-insert MERGE has no result columns
merge into item_stock i
using item_stock_count s on i.item_id = s.item_id and i.team = s.team
when matched then update set on_hand = coalesce(s.counted, i.on_hand)
when not matched then insert (item_id, team, on_hand) values (s.item_id, s.team, coalesce(s.counted, 0))
--> none

--# then a VALUES source with parameters has no result columns
merge into member c
using (values ($1::text, $2::text)) as s(email, display_name) on c.email = s.email
when matched then update set display_name = s.display_name
when not matched then insert (email, display_name) values (s.email, s.display_name)
--> none

--# then a WITH query source has no result columns
with latest as (
  select distinct on (item_id) item_id, new_price
  from item_change
  order by item_id, changed_at desc
)
merge into item p
using latest l on l.item_id = p.id
when matched and p.price <> l.new_price then update set price = l.new_price
--> none

--# then OVERRIDING SYSTEM VALUE into the identity has no result columns
merge into member c
using (select 1 as id, 'x@example.com' as email) s on c.id = s.id
when not matched then insert (id, email) overriding system value values (s.id, s.email)
--> none
