--# setup
create table member (
  id int generated always as identity primary key,
  email text
);

create table item (
  id serial primary key,
  sku text not null unique,
  title text not null,
  price numeric(10, 2) not null
);

create table request_item (
  item_id int not null,
  quantity int not null,
  unit_price numeric(10, 2) not null,
  line_total numeric(12, 2) generated always as (quantity * unit_price) stored
);

create table item_change (
  item_id int not null,
  new_price numeric(10, 2) not null
);

create table item_import (
  sku text primary key,
  price numeric(10, 2) not null
);

--# when a MERGE action or ON condition is invalid
--# then INSERT without title fails on the not-null constraint
merge into item p
using item_import s on p.sku = s.sku
when not matched then insert (sku, price) values (s.sku, s.price)
--> !! postgres-error: null value in column "title" violates not-null constraint\nHint: Column "title" is not nullable and has no default value.

--# then INSERT of DEFAULT into new_price fails on the not-null constraint
merge into item_change pc
using item p on pc.item_id = p.id
when not matched then insert (item_id, new_price) values (p.id, default)
--> !! postgres-error: null value in column "new_price" violates not-null constraint\nHint: Column "new_price" is not nullable and has no default value.
