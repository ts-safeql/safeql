--# setup
create type request_status as enum ('pending', 'paid', 'shipped', 'cancelled');
create domain rating as smallint not null check (value between 1 and 5);

create table member (
  id int primary key
);

create table item (
  id int primary key,
  tags text[] not null
);

create table request (
  id int primary key,
  member_id int not null references member (id),
  status request_status not null,
  placed_at timestamptz not null,
  shipped_at timestamptz,
  coupon text
);

create table request_item (
  request_id int not null references request (id),
  item_id int not null references item (id),
  quantity int not null,
  gift_wrap boolean
);

create table note (
  stars rating
);

--# when an outer query reads the aggregate columns of a derived table
--# then a group key over a nullable column is nullable
select d.coupon, d.uses from (select coupon, count(*) as uses from request group by coupon) as d
--> { coupon: string | null; uses: string }

--# then a group key narrowed by IS NOT NULL comes back as a string
select d.coupon, d.uses from (select coupon, count(*) as uses from request where coupon is not null group by coupon) as d
--> { coupon: string; uses: string }

--# then the difference of two filtered counts comes back as a string
select d.member_id, d.paid, d.cancelled, d.paid - d.cancelled as net from (select member_id, count(*) filter (where status = 'paid') as paid, count(*) filter (where status = 'cancelled') as cancelled from request group by member_id) as d
--> { member_id: number; paid: string; cancelled: string; net: string }

--# then avg() of an interval is nullable
select d.member_id, d.avg_delay from (select member_id, avg(shipped_at - placed_at) as avg_delay from request group by member_id) as d
--> { member_id: number; avg_delay: string | null }

--# then max() of epoch hours is nullable
select d.member_id, d.max_hours from (select member_id, max(extract(epoch from shipped_at - placed_at) / 3600) as max_hours from request group by member_id) as d
--> { member_id: number; max_hours: string | null }

--# then a filtered count divided by count() comes back as a string
select d.request_id, d.wrapped::numeric / d.lines as share from (select request_id, count(*) filter (where gift_wrap) as wrapped, count(*) as lines from request_item group by request_id) as d
--> { request_id: number; share: string }

--# then count() per unnested tag comes back as a string
select d.tag, d.items from (select t.tag, count(*) as items from item p cross join unnest(p.tags) as t (tag) group by t.tag) as d
--> { tag: string; items: string }

--# then sum() filtered by an array parameter comes back as a string
select d.item_id, d.units from (select item_id, sum(quantity) as units from request_item where request_id = any($1::int[]) group by item_id) as d
--> { item_id: number; units: string }

--# then max() minus min() of a timestamp comes back as an interval string
select d.member_id, d.last_at - d.first_at as span from (select member_id, min(placed_at) as first_at, max(placed_at) as last_at from request group by member_id) as d
--> { member_id: number; span: string }

--# then a ratio over NULLIF() is nullable
select d.member_id, d.cancelled::numeric / nullif(d.total, 0) as cancel_rate from (select member_id, count(*) filter (where status = 'cancelled') as cancelled, count(*) as total from request group by member_id) as d
--> { member_id: number; cancel_rate: string | null }
--~ cancel_rate is never null: each group has a row, so count(*) is never 0

--# then a group key of the rating domain column is nullable
select d.stars, d.n from (select stars, count(*) as n from note group by stars) as d
--> { stars: number | null; n: string }
--~ stars is never null: the rating domain rejects NULL
