--# setup
create table member (
  id int primary key,
  email text not null,
  display_name text
);

create table guest (
  id int primary key,
  email text not null,
  display_name text
);

create function forget_name() returns trigger language plpgsql as $$
begin
  new.display_name := null;
  return new;
end
$$;

create trigger guest_forget_name before update on guest for each row execute function forget_name();

create table visitor (
  id int primary key,
  email text not null,
  display_name text
);

create rule visitor_update as on update to visitor
  do instead update member set email = new.email where member.id = old.id
  returning member.id, member.email, null::text;

create view member_card as select id, email, display_name from member;

create function forget_card_name() returns trigger language plpgsql as $$
begin
  new.display_name := null;
  return new;
end
$$;

create trigger member_card_update instead of update on member_card for each row execute function forget_card_name();

create function found_at(p_id int, p_spot tid) returns text language sql stable as $$
  select 'found' from member where id = p_id and ctid = p_spot
$$;

insert into member values (1, 'ada@example.com', 'Ada'), (2, 'alan@example.com', null);
insert into guest values (1, 'ada@example.com', 'Ada');
insert into visitor values (1, 'ada@example.com', 'Ada');

--# when DELETE's WHERE refuses NULL for a column
--# then the returned column is non-null
delete from member where display_name is not null returning id, display_name
--> { id: number; display_name: string }

--# when UPDATE's WHERE refuses NULL for a column the SET leaves alone
--# then the returned column is non-null
update member set email = lower(email) where display_name is not null returning email, display_name
--> { email: string; display_name: string }

--# then a column the SET changes stays nullable
update member set display_name = nullif(display_name, 'Ada') where display_name is not null returning display_name
--> { display_name: string | null }

--# then a value read from ctid stays nullable, as the updated row moves
update member set email = lower(email) where found_at(id, ctid) is not null returning found_at(id, ctid) as found
--> { found: string | null }

--# then a BEFORE trigger on the table keeps the column nullable
update guest set email = lower(email) where display_name is not null returning display_name
--> { display_name: string | null }

--# then an INSTEAD rule keeps the column nullable
update visitor set email = lower(email) where display_name is not null returning display_name
--> { display_name: string | null }

--# then a view keeps the column nullable
update member_card set email = lower(email) where display_name is not null returning display_name
--> { display_name: string | null }

--# when a trigger or a rule changes the row an UPDATE writes
--# then a literal set through a BEFORE trigger stays nullable
update guest set display_name = 'Ada' where id = 1 returning display_name
--> { display_name: string | null }

--# then a literal set through an INSTEAD rule stays nullable
update visitor set display_name = 'Ada' where id = 1 returning display_name
--> { display_name: string | null }

--# then a literal set through a view stays nullable
update member_card set display_name = 'Ada' where id = 1 returning display_name
--> { display_name: string | null }
