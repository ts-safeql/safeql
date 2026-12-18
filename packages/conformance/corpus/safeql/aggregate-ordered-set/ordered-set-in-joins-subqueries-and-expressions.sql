--# setup
create domain price as numeric(10, 2) check (value >= 0);
create domain rating as smallint not null check (value between 1 and 5);

create table member (
  id int primary key
);

create table item (
  id int primary key,
  price price not null,
  weight_g int
);

create table request (
  id int primary key,
  member_id int not null references member (id)
);

create table request_item (
  request_id int not null references request (id),
  quantity int not null check (quantity > 0)
);

create table note (
  item_id int not null references item (id),
  member_id int references member (id),
  stars rating
);

--# when an ordered-set aggregate is used in a join, subquery or expression
--# then percentile_cont() and mode() over a left joined table are nullable
select p.id, percentile_cont(0.5) within group (order by r.stars) as median_stars, mode() within group (order by r.member_id) as top_reviewer from item p left join note r on r.item_id = p.id group by p.id
--> { id: number; median_stars: number | null; top_reviewer: number | null }

--# then COALESCE with 0 around percentile_disc() is a non-null number
select coalesce(percentile_disc(0.5) within group (order by weight_g), 0) as typical_weight from item
--> { typical_weight: number }

--# then percentile_cont() in a scalar subquery is nullable
select c.id, (select percentile_cont(0.5) within group (order by oi.quantity) from request o join request_item oi on oi.request_id = o.id where o.member_id = c.id) as median_units from member c
--> { id: number; median_units: number | null }

--# then rank() in a scalar subquery is a non-null string
select p.id, (select rank(p.price) within group (order by q.price desc) from item q) as price_rank from item p
--> { id: number; price_rank: string }

--# then percentile_cont() per group cast to int is a non-null number
select percentile_cont(0.5) within group (order by quantity)::int as median_int from request_item group by request_id
--> { median_int: number }
