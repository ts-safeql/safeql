--# setup

create table item (
  id serial primary key,
  sku text not null unique,
  title text not null,
  price numeric(10, 2) not null
);

--# when RETURNING references the excluded row
--# then the query fails because excluded is out of scope in RETURNING
insert into item (sku, title, price) values ('A-1', 'Lamp', 10)
on conflict (sku) do update set price = excluded.price
returning excluded.price
--> !! postgres-error: invalid reference to FROM-clause entry for table "excluded"

--# when the insert target has an alias
--# then SET and RETURNING through the alias p return id and price
insert into item as p (sku, title, price) values ('A-1', 'Lamp', 10)
on conflict (sku) do update set price = p.price + excluded.price
returning p.id, p.price
--> { id: number; price: string }

--# then the table name item fails in SET because the alias replaces the name
insert into item as p (sku, title, price) values ('A-1', 'Lamp', 10)
on conflict (sku) do update set price = item.price + 1
--> !! postgres-error: invalid reference to FROM-clause entry for table "item"
