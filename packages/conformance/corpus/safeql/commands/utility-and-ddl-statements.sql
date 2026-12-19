--# setup
create table item (
  id serial primary key,
  sku text not null
);
create materialized view item_sku as
  select id, sku from item;

--# when a statement is a utility or DDL command
--# then TRUNCATE RESTART IDENTITY CASCADE has no result columns
truncate item restart identity cascade
--> none

--# then REFRESH MATERIALIZED VIEW has no result columns
refresh materialized view item_sku
--> none

--# then a DO block has no result columns
do $$ begin perform 1; end $$
--> none

--# then CREATE TABLE AS has no result columns
create table item_copy as select id, sku from item
--> none

--# when a utility command holds a parameter
--# then CREATE TABLE AS binds it and has no result columns
create table item_copy as select id, sku from item where sku = $1
--> none
