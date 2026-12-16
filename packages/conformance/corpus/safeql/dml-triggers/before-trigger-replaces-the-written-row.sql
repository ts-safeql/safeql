--# setup
create domain item_code as text not null;

create table item (id int primary key, code item_code);
insert into item select 1, (select code from item);

create function replace_row() returns trigger language plpgsql as $$
declare stored item;
begin
  select * into stored from item where code is null limit 1;
  stored.id := new.id;
  return stored;
end
$$;

create trigger item_replace before insert or update on item
  for each row execute function replace_row();

create table parent (id int primary key, code item_code);
create table child () inherits (parent);
insert into child select 1, (select code from parent);

create function keep_row() returns trigger language plpgsql as $$ begin return old; end $$;
create trigger child_keep before update on child for each row execute function keep_row();

--# when a BEFORE trigger can replace the row a statement writes
--# then a column whose domain refuses NULL is nullable after an UPDATE
update item set code = 'a' returning code
--> { code: string | null }

--# then so is one written by INSERT
insert into item (id, code) values (2, 'a') returning code
--> { code: string | null }

--# then so is one written by ON CONFLICT DO UPDATE
insert into item (id, code) values (1, 'a') on conflict (id) do update set code = 'b' returning code
--> { code: string | null }

--# then a trigger on a child table counts for an UPDATE of its parent
update parent set code = 'a' returning code
--> { code: string | null }

--# then a child's trigger does not count for UPDATE ONLY
update only parent set code = 'a' returning code
--> { code: string }

--# then a child's trigger does not count for an upsert into its parent
insert into parent (id, code) values (2, 'a') on conflict (id) do update set code = 'b' returning code
--> { code: string }

--# then a child's trigger does not count for an INSERT into its parent
insert into parent (id, code) values (2, 'a') returning code
--> { code: string }
