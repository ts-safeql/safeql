--# setup

create table member (
  id int generated always as identity primary key,
  email text not null,
  created_at timestamptz not null default now()
);

create table request (
  id bigint primary key
);

create table request_item (
  request_id bigint not null references request (id),
  line_no int not null,
  item_id int not null,
  quantity int not null,
  unit_price numeric(10, 2) not null,
  line_total numeric(12, 2) generated always as (quantity * unit_price) stored
);

create table team (
  id int generated always as identity primary key,
  name text not null
);

--# when a column is GENERATED ALWAYS AS IDENTITY
--# then an explicit id fails because only DEFAULT is allowed
insert into member (id, email) values (1, 'ann@example.com') returning id
--> !! postgres-error: cannot insert a non-DEFAULT value into column "id"

--# then OVERRIDING SYSTEM VALUE returns id and created_at as non-null
insert into member (id, email) overriding system value values (1, 'ann@example.com') returning id, created_at
--> { id: number; created_at: Date }

--# when a column is a stored generated column
--# then line_total and quantity * unit_price are non-null strings
insert into request_item (request_id, line_no, item_id, quantity, unit_price) values (1, 1, 1, 2, 9.99) returning line_total, quantity * unit_price as computed
--> { line_total: string; computed: string }
--~ runtime error: insert or update on table "request_item" violates foreign key constraint "request_item_request_id_fkey" (23503)

--# then an explicit line_total fails because only DEFAULT is allowed
insert into request_item (request_id, line_no, item_id, quantity, unit_price, line_total) values (1, 1, 1, 2, 9.99, 19.98)
--> !! postgres-error: cannot insert a non-DEFAULT value into column "line_total"

--# then a positional DEFAULT returns every column non-null
insert into request_item values (1, 1, 1, 2, 9.99, default) returning *
--> { request_id: string; line_no: number; item_id: number; quantity: number; unit_price: string; line_total: string }
--~ runtime error: insert or update on table "request_item" violates foreign key constraint "request_item_request_id_fkey" (23503)

--# when OVERRIDING SYSTEM VALUE omits a required column
--# then the insert fails on the not-null name column
insert into team (id) overriding system value values (1)
--> !! postgres-error: null value in column "name" violates not-null constraint\nHint: Column "name" is not nullable and has no default value.
