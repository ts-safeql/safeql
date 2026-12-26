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

create table price_update (
  update_sku text primary key,
  new_price numeric(10, 2) not null
);

create table item_note (
  note_sku text primary key,
  note text not null
);

create function current_rate() returns table (currency text, rate numeric)
  language plpgsql as $$ begin return query select null::text, null::numeric; end $$;

insert into item values (-1, 'Z-1', 'Lamp', 10, null);
insert into item_import values ('Y-1', 'Desk', 20, true);
insert into price_update values ('Z-1', 12);
insert into item_note values ('Y-1', 'sale');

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

--# then source columns are non-null when BY SOURCE does nothing
merge into item p
using item_import s on p.sku = s.sku
when matched then update set price = s.price
when not matched then insert (sku, title, price) values (s.sku, s.sku, s.price)
when not matched by source then do nothing
returning s.sku, s.discontinue, p.id
--> { sku: string; discontinue: boolean; id: number }

--# then imported_price is nullable after a BY SOURCE UPDATE
merge into item p
using item_import s on p.sku = s.sku
when not matched by target then insert (sku, title, price) values (s.sku, s.sku, s.price)
when not matched by source then update set discontinued_at = now()
returning s.price as imported_price, p.price
--> { imported_price: string | null; price: string }

--# then VALUES source columns are nullable after a BY SOURCE DELETE
merge into item_stock_count sc
using (values (1, 'east', 3), (2, 'west', null)) as s(item_id, team, counted)
on sc.item_id = s.item_id and sc.team = s.team
when matched then update set counted = s.counted
when not matched then insert values (s.item_id, s.team, s.counted)
when not matched by source then delete
returning s.item_id as source_item, s.counted as source_counted, sc.counted
--> { source_item: number | null; source_counted: number | null; counted: number | null }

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

--# when MERGE RETURNING * reads a source with its own column names
--# then the source's columns come first, then the target's
merge into item p
using price_update u on p.sku = u.update_sku
when matched then update set price = u.new_price
returning *
--> { update_sku: string; new_price: string; id: number; sku: string; title: string; price: string; discontinued_at: Date | null }

--# then the source's columns are nullable after a BY SOURCE DELETE
merge into item p
using price_update u on p.sku = u.update_sku
when matched then update set price = u.new_price
when not matched by source then delete
returning *
--> { update_sku: string | null; new_price: string | null; id: number; sku: string; title: string; price: string; discontinued_at: Date | null }

--# then a left-joined table in the source keeps its nullable columns
merge into item p
using price_update u left join item_note n on n.note_sku = u.update_sku on p.sku = u.update_sku
when matched then update set price = u.new_price
returning *
--> { update_sku: string; new_price: string; note_sku: string | null; note: string | null; id: number; sku: string; title: string; price: string; discontinued_at: Date | null }

--# then a PL/pgSQL function in the source doesn't change that
merge into item p
using price_update u cross join current_rate() on p.sku = u.update_sku
when matched then update set price = u.new_price
when not matched by source then delete
returning *
--> { update_sku: string | null; new_price: string | null; currency: string | null; rate: string | null; id: number; sku: string; title: string; price: string; discontinued_at: Date | null }
