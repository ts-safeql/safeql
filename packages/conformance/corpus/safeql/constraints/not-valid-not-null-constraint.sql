--# min_version 180000

--# setup
create table member_contact (
  id int primary key,
  email text,
  phone text
);
insert into member_contact values (1, null, '555');
alter table member_contact add constraint member_contact_email_not_null not null email not valid;

--# when a NOT NULL constraint is added NOT VALID
--# then SELECT returns email as nullable
select id, email from member_contact
--> { id: number; email: string | null }

--# then DELETE RETURNING returns email as nullable
delete from member_contact where id = $1 returning id, email
--> { id: number; email: string | null }

--# then UPDATE RETURNING returns email as a string and phone as nullable
update member_contact set phone = '556' where id = 1 returning email, phone
--> { email: string; phone: string | null }
--~ runtime error: null value in column "email" of relation "member_contact" violates not-null constraint (23502)

--# then an INSERT without email fails on the not-null constraint
insert into member_contact (id, phone) values (2, '557')
--> !! postgres-error: null value in column "email" violates not-null constraint\nHint: Column "email" is not nullable and has no default value.

--# then INSERT RETURNING returns email as non-null
insert into member_contact (id, email) values (2, 'b@example.com') returning email
--> { email: string }
