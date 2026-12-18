--# setup
create type request_status as enum ('pending', 'paid', 'shipped', 'cancelled');
create domain price as numeric(10, 2) check (value >= 0);
create domain rating as smallint not null check (value between 1 and 5);

create table member (
  id int primary key
);

create table item (
  price price not null,
  discount price
);

create table request (
  id int primary key,
  member_id int not null references member (id),
  status request_status not null
);

create table request_item (
  request_id int not null references request (id),
  quantity int not null check (quantity > 0)
);

create table note (
  stars rating
);

--# when an aggregate is wrapped in COALESCE
--# then COALESCE of sum() and 0 is non-null
select c.id, coalesce(sum(oi.quantity), 0) as units from member c left join request o on o.member_id = c.id left join request_item oi on oi.request_id = o.id group by c.id
--> { id: number; units: string }

--# then COALESCE of two max() calls is nullable
select coalesce(max(discount), max(price)) as best from item
--> { best: string | null }

--# when an aggregate is wrapped in a function or a cast
--# then round() and a float8 cast of avg() are nullable
select round(avg(stars), 2) as rounded, avg(stars)::float8 as as_float from note
--> { rounded: string | null; as_float: number | null }

--# then only sum()::int is nullable
select count(*)::int as n, sum(quantity)::int as units from request_item
--> { n: number; units: number | null }

--# when sum() is taken over a CASE
--# then a CASE without ELSE makes the sum nullable
select sum(case when status = 'paid' then 1 end) as paid from request group by member_id
--> { paid: string | null }

--# then a CASE with ELSE 0 makes the sum non-null
select member_id, sum(case when status = 'paid' then 1 else 0 end) as paid from request group by member_id
--> { member_id: number; paid: string }
