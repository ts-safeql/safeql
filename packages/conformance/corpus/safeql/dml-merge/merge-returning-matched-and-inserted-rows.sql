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
