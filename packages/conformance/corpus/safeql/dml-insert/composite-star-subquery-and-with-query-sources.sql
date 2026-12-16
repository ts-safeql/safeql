--# setup
create table item (id bigserial primary key);

create table item_revision (
  item_id bigint not null references item (id),
  revision int not null,
  body text not null,
  primary key (item_id, revision)
);

--# when INSERT values come from a composite, subquery or WITH query
--# then a VALUES row expanded from a composite returns every column
insert into item_revision values ((row(1, 1, 'first')::item_revision).*) returning *
--> { item_id: string; revision: number; body: string }
--~ runtime error: insert or update on table "item_revision" violates foreign key constraint "item_revision_item_id_fkey" (23503)

--# then a SELECT expanding a composite with .* returns revision and body
insert into item_revision select (r).* from (select row(1, 2, 'second')::item_revision as r) as s returning revision, body
--> { revision: number; body: string }
--~ runtime error: insert or update on table "item_revision" violates foreign key constraint "item_revision_item_id_fkey" (23503)

--# then a scalar subquery for revision returns revision as a number
insert into item_revision (item_id, revision, body)
values (1, (select coalesce(max(revision), 0) + 1 from item_revision where item_id = 1), 'next')
returning revision
--> { revision: number }
--~ runtime error: insert or update on table "item_revision" violates foreign key constraint "item_revision_item_id_fkey" (23503)

--# then RETURNING body is non-null from the target, though the source has a null
with incoming (item_id, body) as (values (1::bigint, 'x'), (2, null))
insert into item_revision (item_id, revision, body)
select item_id, 1, body from incoming
returning item_id, body
--> { item_id: string; body: string }
--~ runtime error: null value in column "body" of relation "item_revision" violates not-null constraint (23502)
