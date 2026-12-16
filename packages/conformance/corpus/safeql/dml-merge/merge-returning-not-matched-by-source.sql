--# min_version 170000

--# setup
create table item (
  id serial primary key,
  sku text not null unique,
  title text not null,
  price numeric(10, 2) not null,
  discontinued_at timestamptz
);

create table item_import (
  sku text primary key,
  title text,
  price numeric(10, 2) not null,
  discontinue boolean not null default false
);

create table item_stock_count (
  item_id int not null,
  team text not null,
  counted int,
  primary key (item_id, team)
);

insert into item values (-1, 'Z-1', 'Lamp', 10, null);
insert into item_import values ('Y-1', 'Desk', 20, true);

--# when MERGE has a NOT MATCHED BY SOURCE action
--# then source columns are nullable after a BY SOURCE DELETE
merge into item p
using item_import s on p.sku = s.sku
when matched then update set price = s.price
when not matched by source then delete
returning s.sku as imported_sku, s.price as imported_price, p.id, merge_action() as action
--> { imported_sku: string | null; imported_price: string | null; id: number; action: string }

--# then source columns are nullable when BY SOURCE is the only action
merge into item p
using item_import s on p.sku = s.sku
when not matched by source then delete
returning p.sku, s.title, s.discontinue
--> { sku: string; title: string | null; discontinue: boolean | null }

--# then imported_price is nullable after a BY SOURCE UPDATE
merge into item p
using item_import s on p.sku = s.sku
when not matched by target then insert (sku, title, price) values (s.sku, s.sku, s.price)
when not matched by source then update set discontinued_at = now()
returning s.price as imported_price, p.price
--> { imported_price: string | null; price: string }

--# then to_jsonb() of the source row is nullable
merge into item p
using item_import s on p.sku = s.sku
when matched then update set price = s.price
when not matched by source then delete
returning to_jsonb(s) as source_row, p.id
--> { source_row: { sku: string; title: string | null; price: number; discontinue: boolean } | null; id: number }

--# then s.* columns are nullable after a BY SOURCE UPDATE
merge into item p
using item_import s on p.sku = s.sku
when matched then update set price = s.price
when not matched by source and p.discontinued_at is null then update set discontinued_at = now()
returning s.*, p.id, p.discontinued_at
--> { sku: string | null; title: string | null; price: string | null; discontinue: boolean | null; id: number; discontinued_at: Date | null }

--# then RETURNING * fails because source and target share column names
merge into item p
using item_import s on p.sku = s.sku
when matched then update set price = s.price
when not matched by source and p.discontinued_at is null then update set discontinued_at = now()
returning *
--> !! duplicate-columns: Duplicate columns: item_import.sku, item_import.title, item_import.price, item.sku, item.title, item.price
