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

--# then count(coupon) is a non-null bigint string
select count(coupon) as with_coupon from request
--> { with_coupon: string }

--# when sum() is taken
--# then sum() without GROUP BY is nullable
select sum(quantity) as units from request_item
--> { units: string | null }

--# then sum() of a not-null column per group is non-null
select request_id, sum(quantity) as units from request_item group by request_id
--> { request_id: number; units: string }

--# then sum() of a nullable column per group is nullable
select item_id, sum(helpful_votes) as votes from note group by item_id
--> { item_id: number; votes: string | null }

--# then sum() of unit_price times quantity per group is non-null
select request_id, sum(unit_price * quantity) as total from request_item group by request_id
--> { request_id: number; total: string }

--# when avg() is taken
--# then avg() of a not-null domain per group is nullable
select item_id, avg(stars) as mean_stars from note group by item_id
--> { item_id: number; mean_stars: string | null }
--~ mean_stars is never null: the rating domain rejects NULL, and each group has a row

--# then avg() without GROUP BY is nullable
select avg(price) as mean_price from item
--> { mean_price: string | null }

--# when count() is used in arithmetic or without FROM
--# then count(*) minus count(email) is non-null
select count(*) - count(email) as missing_email from member
--> { missing_email: string }

--# then count(1) without FROM is non-null
SELECT count(1)
--> { count: string }
