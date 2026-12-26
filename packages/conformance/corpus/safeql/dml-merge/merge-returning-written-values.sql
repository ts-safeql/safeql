--# min_version 170000

--# setup
create table member (
  id int primary key,
  name text not null,
  nickname text,
  age int
);

create table member_import (
  id int primary key,
  name text not null,
  nickname text
);

create table note (
  id int primary key,
  body text
);

create function clear_body() returns trigger language plpgsql as $$
begin
  new.body := null;
  return new;
end $$;

create trigger clear_inserted_body before insert on note
for each row execute function clear_body();

insert into member values (1, 'Ann', null, null), (2, 'Lee', null, null);
insert into member_import values (1, 'Ann', null), (3, 'Bo', null);
insert into note values (1, null);

--# when every MERGE action writes a non-null value to a nullable column
--# then an upsert that falls back to the target's name returns it as non-null
merge into member m
using member_import s on m.id = s.id
when matched then update set nickname = coalesce(s.nickname, m.name)
when not matched then insert (id, name, nickname) values (s.id, s.name, 'b')
returning m.nickname
--> { nickname: string }

--# then a value from a NOT NULL source column is non-null
merge into member m
using member_import s on m.id = s.id
when matched then update set nickname = s.name
when not matched then insert (id, name, nickname) values (id, name, name)
returning m.nickname
--> { nickname: string }

--# then a BY SOURCE action can write the target's own name
merge into member m
using member_import s on m.id = s.id
when matched then update set nickname = s.name
when not matched then insert (id, name, nickname) values (s.id, s.name, s.name)
when not matched by source then update set nickname = name
returning m.nickname, s.name as imported_name
--> { nickname: string; imported_name: string | null }

--# then an action that does nothing returns no row, so it doesn't count
merge into member m
using member_import s on m.id = s.id
when matched then update set nickname = s.name
when not matched then do nothing
returning m.nickname
--> { nickname: string }

--# when a MERGE action can return the column as NULL
--# then a column that only one of the actions writes is nullable
merge into member m
using member_import s on m.id = s.id
when matched then update set nickname = s.name
when not matched then insert (id, name, age) values (s.id, s.name, 30)
returning m.nickname, m.age
--> { nickname: string | null; age: number | null }

--# then a value from a nullable source column is nullable
merge into member m
using member_import s on m.id = s.id
when matched then update set nickname = s.nickname
when not matched then insert (id, name, nickname) values (s.id, s.name, s.name)
returning m.nickname
--> { nickname: string | null }

--# then a DELETE action returns the old, nullable value
merge into member m
using member_import s on m.id = s.id
when matched and s.nickname is null then delete
when matched then update set nickname = s.name
when not matched then insert (id, name, nickname) values (s.id, s.name, s.name)
returning m.nickname
--> { nickname: string | null }

--# when a BEFORE INSERT trigger sets the column to NULL
--# then the column is nullable when the MERGE can insert
merge into note n
using member_import s on n.id = s.id
when matched then update set body = s.name
when not matched then insert (id, body) values (s.id, s.name)
returning n.body
--> { body: string | null }

--# then the column is non-null when the MERGE only updates
merge into note n
using member_import s on n.id = s.id
when matched then update set body = s.name
returning n.body
--> { body: string }
