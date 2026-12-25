--# setup
create type request_status as enum ('draft', 'placed', 'shipped');

create table request (
  id int primary key,
  status request_status not null,
  placed_at timestamptz
);

create table request_archive (
  id int not null,
  placed_at timestamptz
);

create function clear_draft_placed_at() returns trigger language plpgsql as $$
begin
  if new.status = 'draft' then
    new.placed_at := null;
  end if;
  return new;
end
$$;

create trigger request_clear_draft before update on request
  for each row execute function clear_draft_placed_at();

create function archive_request() returns trigger language plpgsql as $$
begin
  insert into request_archive values (old.id, old.placed_at);
  return old;
end
$$;

create trigger request_archive before delete on request
  for each row execute function archive_request();

create view open_request as select id, status, placed_at from request;

create table note (
  id int not null,
  kind text not null,
  body text
) partition by list (kind);

create table live_note partition of note for values in ('live');
create table archived_note partition of note for values in ('archived');

create function redact_body() returns trigger language plpgsql as $$
begin
  new.body := null;
  return new;
end
$$;

create trigger archived_note_redact before insert on archived_note
  for each row execute function redact_body();

insert into request values (1, 'placed', now());
insert into note values (1, 'live', 'hello');

--# when a BEFORE row trigger can change the row a WHERE filtered
--# then UPDATE through a view of the table keeps placed_at nullable
update open_request set status = 'draft' where placed_at is not null returning id, placed_at
--> { id: number; placed_at: Date | null }

--# then DELETE RETURNING gives a non-null placed_at, as a trigger can't change it
delete from request where placed_at is not null returning id, placed_at
--> { id: number; placed_at: Date }

--# then a row moved into a partition with an insert trigger keeps body nullable
update note set kind = 'archived' where body is not null returning id, body
--> { id: number; body: string | null }

--# then a body written by the UPDATE that moves the row stays nullable
update note set kind = 'archived', body = 'hello' where kind = 'live' returning id, body
--> { id: number; body: string | null }
