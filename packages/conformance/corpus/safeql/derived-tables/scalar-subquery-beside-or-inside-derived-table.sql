--# setup
create domain price as numeric(10, 2) check (value >= 0);

create table member (
  id int primary key,
  country text not null
);

create table item (
  id int primary key,
  category text
);

create table request (
  id int primary key,
  member_id int not null references member (id)
);

create table request_item (
  request_id int not null references request (id),
  item_id int not null references item (id),
  quantity int not null,
  unit_price price not null
);

--# when a derived table holds or sits beside a scalar subquery
--# then avg() of a scalar count column per country comes back as a string
select x.country, avg(x.request) as avg_request from (select c.country, (select count(*) from request o where o.member_id = c.id) as request from member c) as x group by x.country
--> { country: string; avg_request: string }

--# then dividing by a scalar sum() makes the share nullable
select d.category, d.revenue / (select sum(unit_price * quantity) from request_item) as share from (select p.category, sum(oi.unit_price * oi.quantity) as revenue from item p join request_item oi on oi.item_id = p.id group by p.category) as d
--> { category: string | null; share: string | null }
--~ share is never null: a derived row needs a request_item row, which makes the sum non-null

--# then a scalar sum() column is nullable
select z.id, z.units from (select c.id, (select sum(oi.quantity) from request o join request_item oi on oi.request_id = o.id where o.member_id = c.id) as units from member c) as z
--> { id: number; units: string | null }

--# then a group key from a scalar count column is a string
select z.n, count(*) as members from (select (select count(*) from request o where o.member_id = c.id) as n from member c) as z group by z.n
--> { n: string; members: string }
