--# setup
create type request_status as enum ('pending', 'paid', 'shipped', 'cancelled');
create domain price as numeric(10, 2) check (value >= 0);
create domain rating as smallint not null check (value between 1 and 5);

create table member (
  id int primary key,
  name text not null,
  email text not null,
  country text not null
);

create table item (
  id int primary key,
  title text not null,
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
  quantity int not null check (quantity > 0),
  unit_price price not null
);

create table note (
  id int primary key,
  item_id int not null references item (id),
  stars rating,
  body text
);

--# when an aggregate reads the inner side of a LEFT JOIN
--# then count() of the joined column is non-null
select c.id, count(o.id) as request from member c left join request o on o.member_id = c.id group by c.id
--> { id: number; request: string }

--# then sum() of the joined column is nullable
select c.id, sum(oi.quantity) as units from member c left join request o on o.member_id = c.id left join request_item oi on oi.request_id = o.id group by c.id
--> { id: number; units: string | null }

--# then max() and min() of joined not-null columns are nullable
select p.id, max(r.stars) as best, min(r.id) as first_note from item p left join note r on r.item_id = p.id group by p.id
--> { id: number; best: number | null; first_note: number | null }

--# then array_agg() of joined columns has nullable elements
select p.id, array_agg(r.body) as bodies, array_agg(r.id) as note_ids from item p left join note r on r.item_id = p.id group by p.id
--> { id: number; bodies: (string | null)[]; note_ids: (number | null)[] }

--# then bool_and() over the joined rows is nullable
select o.id, bool_and(oi.quantity > 0) as positive from request o left join request_item oi on oi.request_id = o.id group by o.id
--> { id: number; positive: boolean | null }

--# when a RIGHT JOIN result is grouped
--# then the key from the preserved side is non-null
select c.country, count(*) as n from request o right join member c on c.id = o.member_id group by c.country
--> { country: string; n: string }

--# then the key from the null-extended side is nullable
select o.status, count(c.id) as members from request o right join member c on c.id = o.member_id group by o.status
--> { status: 'pending' | 'paid' | 'shipped' | 'cancelled' | null; members: string }

--# when a FULL JOIN result is grouped by both sides
--# then the keys from both sides are nullable
select p.category, c.country, count(*) as n from item p full join member c on c.name = p.title group by p.category, c.country
--> { category: string | null; country: string | null; n: string }

--# when a WITH query is outer joined and aggregated
--# then only max() of the joined side is nullable
WITH x AS (SELECT id, email FROM member)
SELECT x.email, max(o.placed_at) AS last_request, count(o.*) AS request, count(*) AS rows
FROM x
LEFT JOIN request o ON o.member_id = x.id
GROUP BY x.email
--> { email: string; last_request: Date | null; request: string; rows: string }

--# then avg() and min() over a FULL JOIN are nullable
WITH x AS (SELECT id FROM item)
SELECT avg(oi.unit_price) AS avg_price, min(x.id) AS first_item
FROM x
FULL JOIN request_item oi ON oi.item_id = x.id
--> { avg_price: string | null; first_item: number | null }
