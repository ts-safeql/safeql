--# setup

create table item (
  id serial primary key,
  title text not null,
  price numeric(10, 2) not null,
  discount numeric(3, 2),
  sale_price numeric(10, 2) generated always as (price * (1 - discount)) stored
);

create table request_item (
  request_id bigint not null,
  item_id int not null,
  quantity int not null,
  unit_price numeric(10, 2) not null,
  line_total numeric(12, 2) generated always as (quantity * unit_price) stored
);

insert into item (id, title, price, discount) values (-1, 'Lamp', 10, 0.2);
insert into request_item values (-1, -1, 1, 12);

--# when UPDATE SET assigns from a subquery or to a generated column
--# then price set from a max() subquery is a non-null string
update item set price = (select max(ol.unit_price) from request_item ol where ol.item_id = item.id) returning id, price
--> { id: number; price: string }

--# then setting a generated column to a value fails
update request_item set line_total = 0
--> !! postgres-error: column "line_total" can only be updated to DEFAULT

--# then line_total set to DEFAULT is a non-null string
update request_item set line_total = default, quantity = 3 where request_id = 1 returning line_total
--> { line_total: string }

--# then title and price set from a row subquery are non-null strings
update item set (title, price) = (select p2.title, p2.price from item p2 where p2.id = 1) where id = 2 returning title, price
--> { title: string; price: string }

--# then a generated sale_price whose input the SET clears is nullable
update item set discount = null where sale_price is not null returning id, sale_price
--> { id: number; sale_price: string | null }
