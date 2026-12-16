-- A NOT NULL domain column written from an expression is nullable in RETURNING.
--
-- Postgres checks a domain's NOT NULL only when a value is converted into the domain. SafeQL can see that
-- conversion for constants, parameters, ARRAY constructors, the domain's default and a copy of excluded.
-- Any other expression, such as a column, a subquery or a function, may already be of the domain type and
-- skip the check, so the column stays nullable.

--# setup
create domain qty as integer not null default 0 check (value >= 0);
create domain strict_code as text not null;

create table item (
  id serial primary key
);

create table item_stock (
  item_id int not null,
  team text not null,
  on_hand qty,
  reserved int not null default 0,
  available int generated always as (on_hand - reserved) stored,
  primary key (item_id, team)
);

create table request_item (
  request_id bigint not null,
  item_id int not null,
  quantity int not null
);

create table member (
  id int primary key,
  code strict_code default 'X'
);

--# when an expression of another type fills a NOT NULL domain column
--# then the qty domain column and the generated column are nullable
insert into item_stock (item_id, team, on_hand) values (1, 'east', 5)
on conflict (item_id, team) do update set on_hand = item_stock.on_hand + excluded.on_hand
returning on_hand, available
--> { on_hand: number | null; available: number | null }
--~ on_hand is never null: the qty domain rejects NULL, so the insert fails before it returns one
--~ available is never null: the qty domain rejects NULL, so the insert fails before it returns one

--# then on_hand from the qty domain comes back nullable
insert into item_stock (item_id, team, on_hand)
select p.id, 'main', coalesce(sum(ol.quantity), 0)
from item p
left join request_item ol on ol.item_id = p.id
group by p.id
on conflict (item_id, team) do update set on_hand = excluded.on_hand
returning item_id, on_hand
--> { item_id: number; on_hand: number | null }
--~ on_hand is never null: the qty domain rejects NULL, so the insert fails before it returns one

--# then on_hand filled from a sum() of deleted rows is nullable
with moved as (
  delete from request_item where request_id = $1 returning item_id, quantity
)
insert into item_stock (item_id, team, on_hand)
select item_id, 'returns', sum(quantity) from moved group by item_id
returning *
--> { item_id: number; team: string; on_hand: number | null; reserved: number; available: number | null }
--~ on_hand is never null: the qty domain rejects NULL, so the insert fails before it returns one
--~ available is never null: the qty domain rejects NULL, so the insert fails before it returns one

--# when a column default fills a NOT NULL domain column
--# then code filled by its column default is nullable
insert into member (id) values (1) returning code
--> { code: string | null }
--~ code is never null: the column default is 'X'
