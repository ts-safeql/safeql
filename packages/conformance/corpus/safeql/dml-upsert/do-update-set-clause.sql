--# setup

create domain qty as integer not null default 0 check (value >= 0);

create table member (
  email text not null unique,
  display_name text
);

create table item (
  id serial primary key,
  sku text not null unique,
  title text not null,
  price numeric(10, 2) not null,
  currency text,
  discontinued_at timestamptz
);

create table item_stock (
  item_id int not null references item (id),
  team text not null,
  on_hand qty,
  reserved int not null default 0,
  available int generated always as (on_hand - reserved) stored,
  primary key (item_id, team)
);

create table team (
  id int primary key,
  name text not null
);

--# when DO UPDATE SET assigns columns of the conflicting row
--# then excluded.price sets the price and currency comes back nullable
insert into item (sku, title, price) values ('A-1', 'Lamp', 10)
on conflict (sku) do update set price = excluded.price
returning id, price, currency
--> { id: number; price: string; currency: string | null }

--# then RETURNING * after a guarded DO UPDATE has on_hand as a number
insert into item_stock (item_id, team, on_hand) values (1, 'east', 5)
on conflict (item_id, team) do update set on_hand = excluded.on_hand
where item_stock.reserved < excluded.on_hand
returning *
--> { item_id: number; team: string; on_hand: number; reserved: number; available: number | null }
--~ runtime error: insert or update on table "item_stock" violates foreign key constraint "item_stock_item_id_fkey" (23503)
--~ available is never null: on_hand and reserved are not null

--# then discontinued_at set to null is nullable
insert into item (sku, title, price) values ('A-1', 'Lamp', 10)
on conflict (sku) do update set discontinued_at = null
returning discontinued_at
--> { discontinued_at: Date | null }

--# then setting the key column returns the id as a number
insert into team (id, name) values (1, 'Blue')
on conflict (id) do update set id = excluded.id + 100
returning id, name
--> { id: number; name: string }

--# then a max() subquery assigned to price returns the price as a string
insert into item (sku, title, price) values ('A-1', 'Lamp', 10)
on conflict (sku) do update set price = (select max(p.price) from item p)
returning price
--> { price: string }

--# then a multi-column SET from excluded returns title and price
insert into item (sku, title, price) values ('A-1', 'Lamp', 10)
on conflict (sku) do update set (title, price) = (excluded.title, excluded.price)
returning title, price
--> { title: string; price: string }

--# then a multi-column SET from a row subquery returns title and price
insert into item (sku, title, price) values ('A-1', 'Lamp', 10)
on conflict (sku) do update set (title, price) = (select p.title, p.price from item p where p.id = 1)
returning title, price
--> { title: string; price: string }

--# then setting a generated column fails because only DEFAULT is allowed
insert into item_stock (item_id, team, on_hand) values (1, 'east', 5)
on conflict (item_id, team) do update set available = 0
--> !! postgres-error: column "available" can only be updated to DEFAULT

--# then setting an unknown column fails because the column does not exist
insert into item_stock (item_id, team, on_hand) values (1, 'east', 5)
on conflict (item_id, team) do update set quantity = 0
--> !! postgres-error: column "quantity" of relation "item_stock" does not exist

--# when DO UPDATE reads the excluded row
--# then an IS DISTINCT FROM guard returns item.id and item.price
insert into item (sku, title, price) values ('A-1', 'Lamp', 10)
on conflict (sku) do update set price = excluded.price
where excluded.price is distinct from item.price
returning item.id, item.price
--> { id: number; price: string }

--# then reserved from excluded is a number and available is nullable
insert into item_stock (item_id, team, on_hand, reserved) values (1, 'east', 5, 1)
on conflict (item_id, team) do update set reserved = excluded.reserved
returning reserved, available
--> { reserved: number; available: number | null }
--~ runtime error: insert or update on table "item_stock" violates foreign key constraint "item_stock_item_id_fkey" (23503)
--~ available is never null: on_hand and reserved are not null

--# then two VALUES rows with the same sku return the price as a string
insert into item (sku, title, price) values ('A-1', 'Lamp', 10), ('A-1', 'Lamp', 12)
on conflict (sku) do update set price = excluded.price
returning price
--> { price: string }
--~ runtime error: ON CONFLICT DO UPDATE command cannot affect row a second time (21000)

--# then display_name is nullable because the inserted value is null
insert into member (email, display_name) values ('ann@example.com', null)
on conflict (email) do update set display_name = coalesce(excluded.display_name, member.display_name, 'anonymous')
returning display_name
--> { display_name: string | null }
