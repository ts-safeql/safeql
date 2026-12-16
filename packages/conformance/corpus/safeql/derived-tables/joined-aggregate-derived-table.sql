--# setup
create type request_status as enum ('pending', 'paid', 'shipped', 'cancelled');
create domain price as numeric(10, 2) check (value >= 0);
create domain rating as smallint not null check (value between 1 and 5);

create table member (
  id int primary key
);

create table item (
  id int primary key,
  title text not null,
  price price not null,
  category text
);

create table request (
  id int primary key,
  member_id int not null references member (id),
  status request_status not null,
  placed_at timestamptz not null
);

create table request_item (
  request_id int not null references request (id),
  item_id int not null references item (id),
  quantity int not null
);

create table note (
  id int primary key,
  item_id int not null references item (id),
  member_id int references member (id),
  stars rating,
  body text,
  helpful_votes bigint
);

insert into member values (-1), (-2);
insert into request values (-1, -1, 'pending', now());
insert into item values (-1, 'Lamp', 10, null);
insert into note values (-1, -1, -2, 5, null, null);

--# when a grouped or distinct derived table is left joined to a table
--# then an anti join on the derived key leaves id and title non-null
select p.id, p.title from item p left join (select distinct item_id from request_item) as sold on sold.item_id = p.id where sold.item_id is null
--> { id: number; title: string }

--# then the joined count, avg() and a scalar max() are nullable
select p.id, s.notes, s.mean_stars, (select max(r.helpful_votes) from note r where r.item_id = p.id) as most_helpful from item p left join (select item_id, count(*) as notes, avg(stars) as mean_stars from note group by item_id) as s on s.item_id = p.id
--> { id: number; notes: string | null; mean_stars: string | null; most_helpful: string | null }

--# then price minus the joined avg() is nullable
select p.id, p.price - d.avg_price as diff from item p left join (select category, avg(price) as avg_price from item where category is not null group by category) as d on d.category = p.category
--> { id: number; diff: string | null }

--# then IS NULL on the joined count comes back as a boolean
select c.id, d.n is null as never_ordered from member c left join (select member_id, count(*) as n from request group by member_id) as d on d.member_id = c.id
--> { id: number; never_ordered: boolean }

--# when two derived aggregate tables are full joined
--# then COALESCE of both keys is a number and both counts are nullable
select coalesce(a.member_id, b.member_id) as member_id, a.requests, b.notes from (select member_id, count(*) as requests from request group by member_id) as a full join (select member_id, count(*) as notes from note where member_id is not null group by member_id) as b on b.member_id = a.member_id
--> { member_id: number; requests: string | null; notes: string | null }

--# then both keys and the note count are nullable
select a.member_id, b.member_id as reviewer, b.notes from (select member_id, count(*) as requests from request group by member_id) as a full join (select member_id, count(*) as notes from note group by member_id) as b on b.member_id = a.member_id
--> { member_id: number | null; reviewer: number | null; notes: string | null }

--# when a derived table is left joined to VALUES, a series or a table
--# then COALESCE of the joined count comes back as a string
select v.status, coalesce(d.n, 0) as n from (values ('pending'::request_status), ('paid'), ('shipped'), ('cancelled')) as v (status) left join (select status, count(*) as n from request group by status) as d on d.status = v.status
--> { status: 'pending' | 'paid' | 'shipped' | 'cancelled'; n: string }

--# then count() per generate_series() day comes back as a string
select g.day::date as day, count(o.id) as requests from generate_series(now() - interval '6 days', now(), interval '1 day') as g (day) left join (select id, placed_at from request) as o on o.placed_at::date = g.day::date group by g.day
--> { day: Date; requests: string }

--# then jsonb_agg() of objects from the joined table is nullable
select c.id, d.items from member c left join (select o.member_id, jsonb_agg(jsonb_build_object('order', o.id, 'status', o.status)) as items from request o group by o.member_id) as d on d.member_id = c.id
--> { id: number; items: { order: number; status: 'pending' | 'paid' | 'shipped' | 'cancelled' }[] | null }

--# when a derived aggregate table is inner joined
--# then avg() of the joined sum per status comes back as a string
select o.status, avg(b.units) as avg_units from request o join (select request_id, sum(quantity) as units from request_item group by request_id) as b on b.request_id = o.id group by o.status
--> { status: 'pending' | 'paid' | 'shipped' | 'cancelled'; avg_units: string }

--# then price minus the joined avg() comes back as a string
select p.id, p.price - d.avg_price as diff from item p join (select category, avg(price) as avg_price from item group by category) as d on d.category = p.category
--> { id: number; diff: string }

--# then array_agg() with FILTER from the joined table is nullable
select p.title, d.bodies from item p join (select item_id, array_agg(body order by id) filter (where body is not null) as bodies from note group by item_id) as d on d.item_id = p.id
--> { title: string; bodies: string[] | null }
