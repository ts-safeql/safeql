--# setup
create table member (
  id int generated always as identity primary key,
  email text not null,
  referred_by int
);

create table item (
  id serial primary key,
  sku text not null,
  price numeric(10, 2) not null
);

create table request_item (
  request_id bigint not null,
  line_no int not null,
  item_id int not null,
  quantity int not null,
  unit_price numeric(10, 2) not null,
  line_total numeric(12, 2) generated always as (quantity * unit_price) stored
);

create table item_change (
  item_id int not null,
  old_price numeric(10, 2),
  new_price numeric(10, 2) not null
);

insert into item (sku, price) values ('A-1', 1), ('A-2', 2);

--# when an INSERT reads rows from a SELECT
--# then an empty SELECT source returns id and email
insert into member (email) select email || '.copy' from member where false returning id, email
--> { id: number; email: string }

--# then old_price from max() over a LEFT JOIN is nullable
insert into item_change (item_id, old_price, new_price)
select p.id, max(pc.new_price), p.price
from item p
left join item_change pc on pc.item_id = p.id
group by p.id
returning item_id, old_price, new_price
--> { item_id: number; old_price: string | null; new_price: string }

--# then referred_by from a left-joined id is nullable
insert into member (email, referred_by)
select 'new@example.com', c.id
from (select 1) as one
left join member c on c.email = 'ref@example.com'
returning referred_by
--> { referred_by: number | null }

--# then a UNION ALL source returns line_no and line_total from the target
insert into request_item (request_id, line_no, item_id, quantity, unit_price)
select 1, 1, id, 1, price from item where sku = 'A-1'
union all
select 1, 2, id, 2, price from item where sku = 'A-2'
returning line_no, line_total
--> { line_no: number; line_total: string }
