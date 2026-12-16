--# min_version 180000

--# setup

create table request_shipment (
  id int generated always as identity primary key,
  request_id bigint not null,
  weight_g int not null,
  box_count int not null default 1,
  weight_per_box numeric generated always as (weight_g::numeric / box_count) virtual,
  carrier text
);

--# when a column is a virtual generated column
--# then INSERT RETURNING has weight_per_box as a string and carrier nullable
insert into request_shipment (request_id, weight_g, box_count) values (1, 1200, 3) returning id, weight_per_box, carrier
--> { id: number; weight_per_box: string; carrier: string | null }

--# then old and new weight_per_box after an UPDATE are non-null strings
update request_shipment set box_count = box_count + 1 returning old.weight_per_box as before, new.weight_per_box as after
--> { before: string; after: string }

--# then an explicit weight_per_box fails because only DEFAULT is allowed
insert into request_shipment (request_id, weight_g, weight_per_box) values (1, 1200, 400)
--> !! postgres-error: cannot insert a non-DEFAULT value into column "weight_per_box"
