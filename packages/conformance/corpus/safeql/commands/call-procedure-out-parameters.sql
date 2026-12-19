--# setup

create table item (
  id serial primary key,
  title text not null
);
create procedure restock(item_id int, inout added int, out total int)
  language plpgsql as $$
begin
  added := coalesce(added, 0);
  total := added;
end
$$;
create procedure touch_item(item_id int)
  language sql as $$ update item set title = title where id = item_id $$;

--# when a procedure is called with CALL
--# then OUT and INOUT parameters come back as nullable columns
call restock(1, 5, null)
--> { added: number | null; total: number | null }
--~ added is never null: restock() sets both from coalesce(added, 0)
--~ total is never null: restock() sets both from coalesce(added, 0)

--# then a procedure with no OUT parameters has no result columns
call touch_item(1)
--> none

--# when CALL passes parameters
--# then the parameters bind and the OUT columns come back nullable
call restock($1, $2, null)
--> { added: number | null; total: number | null }
--~ added is never null: restock() sets both from coalesce(added, 0)
--~ total is never null: restock() sets both from coalesce(added, 0)
