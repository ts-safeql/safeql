--# setup
create table member (
  id int generated always as identity primary key,
  first_name text not null,
  last_name text,
  deleted_at timestamptz
);
create rule member_soft_delete as on delete to member
  do instead update member set deleted_at = now() where id = old.id
  returning member.*;

create table member_slug (
  member_id int primary key,
  slug text not null
);

create view member_directory as
  select m.id, m.first_name, m.last_name, s.slug
  from member m
  left join member_slug s on s.member_id = m.id;
create function member_directory_update() returns trigger language plpgsql as $$
begin
  update member set first_name = new.first_name, last_name = new.last_name where id = old.id;
  return new;
end
$$;
create trigger member_directory_update instead of update on member_directory
  for each row execute function member_directory_update();

create view named_member as
  select id, first_name, last_name from member where last_name is not null
  with check option;

create view member_count as
  select count(*) as total from member;

create table team (
  id int primary key,
  name text not null,
  motto text
);
create view team_with_motto as
  select id, name, motto from team where motto is not null;
create view team_names as
  select id, name, motto from team;

insert into team values (1, 'core', null), (2, 'web', 'ship it');

--# when a view has an update trigger and no insert trigger
--# then every column from UPDATE RETURNING is nullable
update member_directory set first_name = 'Ann' where id = 1 returning id, first_name, slug
--> { id: number | null; first_name: string | null; slug: string | null }
--~ id is never null: the trigger returns NEW, with the matched id and first_name 'Ann'
--~ first_name is never null: the trigger returns NEW, with the matched id and first_name 'Ann'

--# then INSERT fails because the view has no INSERT trigger or rule
insert into member_directory (id, first_name) values (1, 'Ann')
--> !! postgres-error: cannot insert into view "member_directory"

--# when a view has WITH CHECK OPTION
--# then INSERT RETURNING gives a non-null last_name from the view WHERE
insert into named_member (first_name, last_name) values ('Ann', 'Lee') returning id, last_name
--> { id: number; last_name: string }

--# then UPDATE RETURNING gives a non-null last_name from the view WHERE
update named_member set last_name = upper(last_name) returning id, first_name, last_name
--> { id: number; first_name: string; last_name: string }

--# when a view aggregates rows
--# then INSERT fails because the aggregate view is not insertable
insert into member_count (total) values (1)
--> !! postgres-error: cannot insert into view "member_count"

--# when a view sits on a table with a DO INSTEAD delete rule
--# then DELETE RETURNING * returns no columns
delete from named_member where id = $1 returning *
--> none

--# when DELETE goes through a view that filters on a column
--# then DELETE RETURNING gives the non-null motto the view held
delete from team_with_motto where id = $1 returning id, motto
--> { id: number; motto: string }

--# then a SELECT through the view reads motto as non-null
select id, motto from team_with_motto
--> { id: number; motto: string }

--# then JSON built from the deleted row has a non-null motto
with gone as (delete from team_with_motto where id = $1 returning *) select json_build_object('motto', motto) as gone from gone
--> { gone: { motto: string } }

--# then the row of the deleted view row as JSON has a non-null motto
delete from team_with_motto where id = $1 returning to_jsonb(team_with_motto) as gone
--> { gone: { id: number; name: string; motto: string } }

--# when DELETE goes through a view with no filter
--# then DELETE RETURNING gives a nullable motto
delete from team_names where id = $1 returning id, motto
--> { id: number; motto: string | null }
