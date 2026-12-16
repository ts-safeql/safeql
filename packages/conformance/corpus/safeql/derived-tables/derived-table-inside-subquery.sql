--# setup
create table member (
  id int primary key
);

create table item (
  id int primary key
);

create table request (
  id int primary key,
  member_id int not null references member (id)
);

create table request_item (
  request_id int not null references request (id),
  item_id int not null references item (id),
  quantity int not null
);

--# when a derived table sits inside a subquery
--# then max() over the derived table in a scalar subquery is nullable
select c.id, (select max(d.units) from (select oi.request_id, sum(oi.quantity) as units from request o join request_item oi on oi.request_id = o.id where o.member_id = c.id group by oi.request_id) as d) as biggest_request from member c
--> { id: number; biggest_request: string | null }

--# then count() over the derived table in a scalar subquery is a string
select c.id, (select count(*) from (select distinct oi.item_id from request o join request_item oi on oi.request_id = o.id where o.member_id = c.id) as d) as distinct_items from member c
--> { id: number; distinct_items: string }

--# then an ARRAY() subquery over the derived table is a number array
select c.id, array(select d.item_id from (select oi.item_id, sum(oi.quantity) as units from request o join request_item oi on oi.request_id = o.id where o.member_id = c.id group by oi.item_id) as d order by d.units desc limit 3) as favourites from member c
--> { id: number; favourites: number[] }

--# then the id comes back as a number with EXISTS over the derived table
select c.id from member c where exists (select 1 from (select member_id, count(*) as n from request group by member_id) as d where d.member_id = c.id and d.n > 5)
--> { id: number }
