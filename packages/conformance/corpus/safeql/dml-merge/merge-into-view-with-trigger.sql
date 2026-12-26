--# min_version 170000

--# setup
create table member (
  id int primary key,
  name text not null
);

create view member_name as select id, name from member;

create function hide_name() returns trigger language plpgsql as $$
begin
  update member set name = new.name where id = old.id;
  new.name := null;
  return new;
end $$;

create trigger hide_name instead of update on member_name
for each row execute function hide_name();

insert into member values (1, 'Ann');

--# when MERGE updates a view through its INSTEAD OF trigger
--# then a NOT NULL column is nullable, since the trigger returns the row
merge into member_name m
using (values (1, 'Bo')) as s(id, name) on m.id = s.id
when matched then update set name = s.name
returning m.name
--> { name: string | null }
