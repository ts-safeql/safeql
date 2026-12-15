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

--# when a FILTER clause is combined with a parameter, a join or DISTINCT
--# then a filtered count() over a left join is a string and max() is nullable
select c.id, count(o.id) filter (where o.status = 'paid') as paid, max(o.placed_at) filter (where o.coupon is null) as plain from member c left join request o on o.member_id = c.id group by c.id
--> { id: number; paid: string; plain: Date | null }
