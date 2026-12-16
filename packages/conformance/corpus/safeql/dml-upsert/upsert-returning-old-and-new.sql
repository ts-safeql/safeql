--# min_version 180000

--# setup

create domain qty as integer not null default 0 check (value >= 0);

create table member (
  id int generated always as identity primary key,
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
  primary key (item_id, team)
);

--# when an upsert returns old and new rows
--# then old columns are nullable and new.id is a number
insert into member (email, display_name) values ('ann@example.com', 'Ann')
on conflict (email) do update set display_name = excluded.display_name
returning old.id as old_id, old.display_name as old_name, new.id as new_id, new.display_name as new_name
--> { old_id: number | null; old_name: string | null; new_id: number; new_name: string | null }
--~ new_name is never null: both the insert and the update write 'Ann'

--# then old.* after DO NOTHING makes every column nullable
insert into item (sku, title, price) values ('A-1', 'Lamp', 10)
on conflict (sku) do nothing
returning old.*
--> { id: number | null; sku: string | null; title: string | null; price: string | null; currency: string | null; discontinued_at: Date | null }

--# then old is null comes back as a boolean created flag
insert into item_stock (item_id, team, on_hand) values (1, 'east', 5)
on conflict (item_id, team) do update set on_hand = excluded.on_hand
where item_stock.on_hand < excluded.on_hand
returning old.on_hand as previous, new.on_hand as current, old is null as created
--> { previous: number | null; current: number; created: boolean }
--~ runtime error: insert or update on table "item_stock" violates foreign key constraint "item_stock_item_id_fkey" (23503)
