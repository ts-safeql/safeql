--# setup

create table member (
  id int generated always as identity primary key,
  email text not null unique,
  display_name text
);

create table item (
  id serial primary key,
  sku text not null unique,
  title text not null,
  price numeric(10, 2) not null
);

--# when an upsert returns rows directly or through a WITH query
--# then DO NOTHING returns id and sku
insert into item (sku, title, price) values ('A-1', 'Lamp', 10) on conflict (sku) do nothing returning id, sku
--> { id: number; sku: string }

--# then xmax = 0 comes back as a boolean inserted flag
insert into member (email, display_name) values ('ann@example.com', 'Ann')
on conflict (email) do update set display_name = excluded.display_name
returning id, (xmax = 0) as inserted
--> { id: number; inserted: boolean }

--# then count(*) over the upsert rows comes back as a string
with up as (
  insert into item (sku, title, price) values ('A-1', 'Lamp', 10), ('A-2', 'Desk', 20)
  on conflict (sku) do update set price = excluded.price
  returning id
)
select count(*) as touched from up
--> { touched: string }

--# then display_name set from a parameter through excluded is nullable
insert into member (email, display_name) values ($1, $2)
on conflict (email) do update set display_name = excluded.display_name
returning email, display_name
--> { email: string; display_name: string | null }

--# then display_name from the left-joined upsert is nullable
with up as (
  insert into member (email, display_name) values ('ann@example.com', 'Ann')
  on conflict (email) do update set display_name = excluded.display_name
  returning id, display_name
)
select c.id, c.email, up.display_name
from member c
left join up on up.id = c.id
--> { id: number; email: string; display_name: string | null }

--# then a get-or-create UNION ALL returns id and email
with ins as (
  insert into member (email) values ($1) on conflict (email) do nothing returning id, email
)
select id, email from ins
union all
select id, email from member where email = $1
--> { id: number; email: string }
