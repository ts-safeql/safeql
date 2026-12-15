--# setup
create domain price as numeric(10, 2) check (value >= 0);
create domain rating as smallint not null check (value between 1 and 5);

create table member (
  email text
);

create table item (
  price price not null
);

create table request (
  coupon text
);

create table request_item (
  request_id int not null,
  quantity int not null check (quantity > 0),
  unit_price price not null
);

create table note (
  item_id int not null,
  stars rating,
  helpful_votes bigint
);

--# when count() is taken over a table
--# then count(*) is a non-null bigint string
select count(*) as n from request
--> { n: string }

--# when sum() is taken
--# then sum() of a not-null column per group is non-null
select request_id, sum(quantity) as units from request_item group by request_id
--> { request_id: number; units: string }

--# when count() is used in arithmetic or without FROM
--# then count(1) without FROM is non-null
SELECT count(1)
--> { count: string }
