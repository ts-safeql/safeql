--# min_version 180000

--# setup
create table item (
  sku text not null unique,
  title text not null,
  price numeric(10, 2) not null
);

create table item_import (
  sku text primary key,
  price numeric(10, 2) not null,
  discontinue boolean not null default false
);

create table price_update (
  update_sku text primary key,
  new_price numeric(10, 2) not null
);

create table member (
  id int primary key,
  nickname text
);

create function current_rate() returns table (currency text, rate numeric)
  language plpgsql as $$ begin return query select null::text, null::numeric; end $$;

insert into item values ('Z-1', 'Lamp', 10);
insert into price_update values ('Y-1', 20);
insert into item_import values ('Z-1', 12, true);
insert into member values (1, null);

--# when MERGE returns old and new rows
--# then old and new price are nullable across DELETE, UPDATE and INSERT
merge into item p
using item_import s on p.sku = s.sku
when matched and s.discontinue then delete
when matched then update set price = s.price
when not matched then insert (sku, title, price) values (s.sku, s.sku, s.price)
returning merge_action() as action, old.price as old_price, new.price as new_price, s.sku
--> { action: string; old_price: string | null; new_price: string | null; sku: string }

--# then new.sku and the source sku are nullable after a BY SOURCE DELETE
merge into item p
using item_import s on p.sku = s.sku
when matched then update set price = s.price
when not matched by source then delete
returning old.sku as old_sku, new.sku as new_sku, s.sku as source_sku
--> { old_sku: string; new_sku: string | null; source_sku: string | null }

--# then old_title after a PL/pgSQL function's columns is nullable for an INSERT
merge into item p
using price_update u cross join current_rate() on p.sku = u.update_sku
when not matched then insert (sku, title, price) values (u.update_sku, u.update_sku, u.new_price)
returning *, old.title as old_title
--> { update_sku: string; new_price: string; currency: string | null; rate: string | null; sku: string; title: string; price: string; old_title: string | null }

--# then only old.nickname can be NULL when every action writes it
merge into member m
using (values (1), (2)) as s(id) on m.id = s.id
when matched then update set nickname = 'a'
when not matched then insert values (s.id, 'b')
returning old.nickname as old_nickname, new.nickname as new_nickname
--> { old_nickname: string | null; new_nickname: string }
