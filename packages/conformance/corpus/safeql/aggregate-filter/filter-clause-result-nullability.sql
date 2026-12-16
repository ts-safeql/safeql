--# setup
create type request_status as enum ('pending', 'paid', 'shipped', 'cancelled');

create table member (
  id int primary key
);

create table team (
  id int primary key
);

create table member_team (
  member_id int not null references member (id),
  team_id int not null references team (id)
);

create table request (
  id int primary key,
  member_id int not null references member (id),
  status request_status not null,
  placed_at timestamptz not null,
  coupon text
);

create table request_item (
  request_id int not null references request (id),
  item_id int not null,
  quantity int not null,
  unit_price numeric(10, 2) not null,
  gift_wrap boolean,
  primary key (request_id, item_id)
);

insert into member values (-1);
insert into request values (-1, -1, 'cancelled', now(), null), (-2, -1, 'cancelled', now(), null);

--# when an aggregate has a FILTER clause
--# then a filtered count(*) over the whole table is a non-null string
select count(*) filter (where status = 'paid') as paid from request
--> { paid: string }

--# then a filtered sum() per group is a nullable string
select member_id, sum(id) filter (where status = 'paid') as paid_ids from request group by member_id
--> { member_id: number; paid_ids: string | null }

--# then array_agg() of coupon filtered to rows with a coupon has string elements
select member_id, array_agg(coupon) filter (where coupon is not null) as coupons from request group by member_id
--> { member_id: number; coupons: string[] | null }

--# then COALESCE of a filtered max() with min() is a non-null Date
select member_id, coalesce(max(placed_at) filter (where status = 'shipped'), min(placed_at)) as reference from request group by member_id
--> { member_id: number; reference: Date }

--# then a filtered jsonb_agg() per group is a nullable number array
select member_id, jsonb_agg(id) filter (where status = 'paid') as paid from request group by member_id
--> { member_id: number; paid: number[] | null }

--# then a filtered percentile_cont() per group is a nullable number
select item_id, percentile_cont(0.5) within group (order by quantity) filter (where gift_wrap) as median_wrapped from request_item group by item_id
--> { item_id: number; median_wrapped: number | null }

--# when a FILTER clause is combined with a parameter, a join or DISTINCT
--# then count(*) filtered on a parameter is a non-null string
select count(*) filter (where quantity > $1) as big from request_item
--> { big: string }

--# then a filtered count() over a left join is a string and max() is nullable
select c.id, count(o.id) filter (where o.status = 'paid') as paid, max(o.placed_at) filter (where o.coupon is null) as plain from member c left join request o on o.member_id = c.id group by c.id
--> { id: number; paid: string; plain: Date | null }

--# then a filtered count(DISTINCT) is a non-null string
select member_id, count(distinct status) filter (where coupon is not null) as kinds from request group by member_id
--> { member_id: number; kinds: string }

--# then sum() filtered on a parameter is a nullable string per group
select request_id, sum(quantity) filter (where unit_price > $1) as pricey from request_item group by request_id
--> { request_id: number; pricey: string | null }

--# when json_agg() of left joined rows has FILTER (WHERE id IS NOT NULL)
--# then json_agg() is a nullable array of team rows with a number id
select json_agg(team.*) filter (where team.id is not null) as member_team from member left join member_team on member.id = member_team.member_id left join team on team.id = member_team.team_id where member.id = $1
--> { member_team: { id: number }[] | null }

--# when a FILTER clause sits inside HAVING or a scalar subquery
--# then a filtered count in HAVING leaves member_id a non-null number
select member_id from request group by member_id having count(*) filter (where status = 'cancelled') > 1
--> { member_id: number }

--# then a filtered count(*) in a scalar subquery is a non-null string
select c.id, (select count(*) filter (where o.status = 'paid') from request o where o.member_id = c.id) as paid from member c
--> { id: number; paid: string }
