--# setup
create table member (
  id int generated always as identity primary key,
  first_name text not null,
  last_name text,
  deleted_at timestamptz
);
create table member_audit (
  member_id int,
  action text not null
);
create rule member_audit_insert as on insert to member
  do also insert into member_audit (member_id, action) values (new.id, 'insert');
create rule member_soft_delete as on delete to member
  do instead update member set deleted_at = now() where id = old.id
  returning member.*;

create table archived_member (
  id int primary key,
  first_name text not null
);
create rule archived_member_read_only as on insert to archived_member do instead nothing;

create table member_note (
  id int primary key,
  member_id int not null,
  body text not null
);
create rule member_note_skip_blank as on insert to member_note
  where new.body = '' do instead nothing;

--# when a table has DO ALSO and DO INSTEAD rules
--# then INSERT under a DO ALSO rule returns the inserted member row
insert into member (first_name) values ('Ann') returning id, first_name, last_name
--> { id: number; first_name: string; last_name: string | null }

--# then DELETE RETURNING under a DO INSTEAD rule returns no columns
delete from member where id = $1 returning id, deleted_at
--> none

--# when a table has an unconditional DO INSTEAD NOTHING rule
--# then INSERT RETURNING fails because the rule has no RETURNING
insert into archived_member (id, first_name) values (1, 'Ann') returning id
--> !! postgres-error: cannot perform INSERT RETURNING on relation "archived_member"

--# then INSERT without RETURNING has no result columns
insert into archived_member (id, first_name) values (1, 'Ann')
--> none

--# when a table has a conditional DO INSTEAD NOTHING rule
--# then INSERT RETURNING fails because the rule has no RETURNING
insert into member_note (id, member_id, body) values (1, 1, $1) returning id
--> !! postgres-error: cannot perform INSERT RETURNING on relation "member_note"

--# then INSERT without RETURNING has no result columns
insert into member_note (id, member_id, body) values (1, 1, $1)
--> none

--# when a table with rules is the target of ON CONFLICT or MERGE
--# then INSERT ON CONFLICT fails because the table has an INSERT rule
insert into member (first_name) values ('Ann') on conflict do nothing
--> !! postgres-error: INSERT with ON CONFLICT clause cannot be used with table that has INSERT or UPDATE rules

--# then MERGE fails because the table has rules
merge into member m
using (select 'Ann' as first_name) s on m.first_name = s.first_name
when not matched then insert (first_name) values (s.first_name)
--> !! postgres-error: cannot execute MERGE on relation "member"
