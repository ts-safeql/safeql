--# setup
create type request_status as enum ('pending', 'paid', 'shipped', 'cancelled');

create table member (
  id int primary key,
  name text not null,
  email text
);

create table item (
  category text,
  weight_g int
);

create table request (
  id int primary key,
  member_id int not null references member (id),
  status request_status not null,
  placed_at timestamptz not null,
  coupon text
);

create table request_item (
  quantity int not null check (quantity > 0)
);

--# when WHERE false removes every row
--# then only max() is nullable
select count(*) as n, max(id) as top from request where false
--> { n: string; top: number | null }

--# then max() per group of a not-null column is non-null
select member_id, count(*) as n, max(id) as top from request where false group by member_id
--> { member_id: number; n: string; top: number }
