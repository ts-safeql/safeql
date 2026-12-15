-- json, jsonb and bytea values whose shape SafeQL can't see are typed any.

--# setup
create table item (
  sku text not null,
  photo bytea not null,
  details json not null,
  tags jsonb
);

insert into item values
  ('A-1', '\xdeadbeef', '{"color": "red"}', '["new"]'),
  ('B-2', '\x', 'null', null);

--# when a column is json, jsonb or bytea
--# then a bytea column is typed any
select photo from item
--> { photo: any }

--# then a json column holding an object or JSON null is typed any
select details from item
--> { details: any }

--# then a jsonb column without NOT NULL is typed any
select tags from item
--> { tags: any }

--# when a query runs under EXPLAIN (FORMAT JSON)
--# then the json plan is a QUERY PLAN of type any
explain (format json) select * from item
--> { 'QUERY PLAN': any }
