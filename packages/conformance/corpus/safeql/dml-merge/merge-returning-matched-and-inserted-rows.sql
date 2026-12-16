--# min_version 170000

--# setup
create domain qty as integer not null default 0 check (value >= 0);

create table member (
  id int generated always as identity primary key,
  email text not null,
  display_name text
);

create table item (
  id serial primary key,
  sku text not null unique,
  title text not null,
  price numeric(10, 2) not null,
  currency char(3),
  discontinued_at timestamptz
);

create table item_stock (
  item_id int not null,
  team text not null,
  on_hand qty,
  reserved int not null default 0,
  available int generated always as (on_hand - reserved) stored,
  primary key (item_id, team)
);

create table request_item (
  item_id int not null
);

create table item_change (
  item_id int not null,
  old_price numeric(10, 2)
);

create table item_import (
  sku text primary key,
  title text,
  price numeric(10, 2) not null,
  discontinue boolean not null default false
);

create table item_stock_count (
  item_id int not null,
  team text not null,
  counted int,
  primary key (item_id, team)
);

create view active_item as
  select id, sku, title, price from item where discontinued_at is null;

insert into member (email) values ('ann@example.com');
insert into item values (-1, 'Z-1', 'Lamp', 10, null, null), (-2, 'Z-2', 'Desk', 20, null, null);
insert into item_import values ('Z-1', null, 12, true), ('Z-3', 'Chair', 30, false);

--# when MERGE returns rows from MATCHED and NOT MATCHED actions
--# then the source price is non-null with only a MATCHED action
merge into item p
using item_import s on p.sku = s.sku
when matched then update set price = s.price
returning s.price as imported_price, p.title, merge_action() as action
--> { imported_price: string; title: string; action: string }

--# then p.* after an INSERT action returns every item column
merge into item p
using item_import s on p.sku = s.sku
when not matched then insert (sku, title, price) values (s.sku, coalesce(s.title, s.sku), s.price)
returning p.*
--> { id: number; sku: string; title: string; price: string; currency: string | null; discontinued_at: Date | null }

--# then remaining from a CASE on merge_action() is nullable
merge into item_stock i
using item_stock_count s on i.item_id = s.item_id and i.team = s.team
when matched and s.counted is null then delete
when matched then update set on_hand = s.counted
when not matched then insert (item_id, team, on_hand) values (s.item_id, s.team, coalesce(s.counted, 0))
returning case merge_action() when 'DELETE' then 0 else i.on_hand end as remaining, s.counted, i.available
--> { remaining: number | null; counted: number | null; available: number | null }
--~ remaining is never null: the qty domain rejects NULL, and a DELETE gives 0
--~ available is never null: on_hand and reserved are not null in every returned row

--# then display_name set to null is nullable
merge into member c
using (select 'ann@example.com' as email) s on c.email = s.email
when matched then update set display_name = null
returning c.display_name, c.email, s.email as source_email
--> { display_name: string | null; email: string; source_email: 'ann@example.com' }

--# then an INSERT action inside WITH fails without the title
with added as (
  merge into item p
  using item_import s on p.sku = s.sku
  when not matched then insert (sku, price) values (s.sku, s.price)
  returning p.id
)
select id from added
--> !! postgres-error: null value in column "title" violates not-null constraint\nHint: Column "title" is not nullable and has no default value.

--# then old_price from a left-joined source is nullable
merge into item p
using (
  select s.sku, s.price, pc.old_price
  from item_import s
  left join item p2 on p2.sku = s.sku
  left join item_change pc on pc.item_id = p2.id
) s on p.sku = s.sku
when matched then update set price = s.price
returning s.old_price, s.price, p.sku
--> { old_price: string | null; price: string; sku: string }

--# then counts grouped by merge_action() in a WITH query are strings
with m as (
  merge into item p
  using item_import s on p.sku = s.sku
  when matched then update set price = s.price
  when not matched then insert (sku, title, price) values (s.sku, s.sku, s.price)
  returning merge_action() as action, p.id
)
select action, count(*) as rows_touched, min(id) as first_id from m group by action
--> { action: string; rows_touched: string; first_id: number }

--# then a DELETE action returns the deleted item columns
merge into item p
using item_import s on p.sku = s.sku
when matched and s.discontinue then delete
returning p.id, p.title, p.discontinued_at, s.discontinue
--> { id: number; title: string; discontinued_at: Date | null; discontinue: boolean }

--# then MERGE into an updatable view returns the view columns
merge into active_item a
using item_import s on a.sku = s.sku
when matched then update set price = s.price
when not matched then insert (sku, title, price) values (s.sku, s.sku, s.price)
returning a.id, a.price, merge_action() as action
--> { id: number; price: string; action: string }

--# then a count(*) subquery in RETURNING comes back as a string
merge into item p
using item_import s on p.sku = s.sku
when matched then update set price = s.price
returning p.id, (select count(*) from request_item ol where ol.item_id = p.id) as lines
--> { id: number; lines: string }

--# then display_name updated from a parameterized source is nullable
merge into member c
using (select $1::text as email, $2::text as display_name) s on c.email = s.email
when matched then update set display_name = coalesce(s.display_name, c.display_name)
when not matched then insert (email, display_name) values (s.email, s.display_name)
returning c.id, c.display_name, merge_action() as action
--> { id: number; display_name: string | null; action: string }
