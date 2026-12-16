--# setup

create table item (
  id serial primary key,
  title text not null,
  price numeric(10, 2) not null
);

create table request_item (
  request_id bigint not null,
  item_id int not null,
  quantity int not null,
  unit_price numeric(10, 2) not null,
  line_total numeric(12, 2) generated always as (quantity * unit_price) stored
);

insert into item values (-1, 'Lamp', 10);
insert into request_item values (-1, -1, 1, 12);

--# when UPDATE SET assigns from a subquery or to a generated column
--# then line_total set to DEFAULT is a non-null string
update request_item set line_total = default, quantity = 3 where request_id = 1 returning line_total
--> { line_total: string }
