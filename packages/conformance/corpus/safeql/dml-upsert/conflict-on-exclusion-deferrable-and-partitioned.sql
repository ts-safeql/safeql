--# setup

create extension if not exists btree_gist;

create table team (
  id int primary key
);

create table team_slot (
  id serial primary key,
  team_id int not null references team (id),
  member text,
  during tstzrange not null,
  constraint team_slot_no_overlap exclude using gist (team_id with =, during with &&)
);

create table item_hold (
  seat text not null,
  holder text,
  constraint item_hold_seat_key unique (seat) deferrable initially immediate
);

create table item_visit (
  path text not null,
  day date not null,
  hits int not null default 1,
  last_referrer text,
  primary key (path, day)
) partition by range (day);
create table item_visit_rest partition of item_visit default;

insert into team values (1);

--# when ON CONFLICT targets a deferrable unique constraint
--# then the insert fails because a deferrable constraint cannot be an arbiter
insert into item_hold (seat, holder) values ('A1', 'ann') on conflict (seat) do nothing
--> !! postgres-error: ON CONFLICT does not support deferrable unique constraints/exclusion constraints as arbiters

--# then DO NOTHING without a target fails too, as it checks every constraint
insert into item_hold (seat, holder) values ('A1', 'ann') on conflict do nothing
--> !! postgres-error: ON CONFLICT does not support deferrable unique constraints/exclusion constraints as arbiters

--# when ON CONFLICT targets an exclusion constraint
--# then DO NOTHING by constraint name returns id and a nullable member
insert into team_slot (team_id, member, during) values (1, 'ann', tstzrange(now(), now() + interval '1 day'))
on conflict on constraint team_slot_no_overlap do nothing
returning id, member
--> { id: number; member: string | null }
--~ member is never null: the statement inserts 'ann'

--# then DO UPDATE fails because an exclusion constraint cannot be its arbiter
insert into team_slot (team_id, member, during) values (1, 'ann', tstzrange(now(), now() + interval '1 day'))
on conflict on constraint team_slot_no_overlap do update set member = excluded.member
--> !! postgres-error: ON CONFLICT DO UPDATE not supported with exclusion constraints

--# then listing the exclusion columns fails because no unique index matches
insert into team_slot (team_id, member, during) values (1, 'ann', tstzrange(now(), now() + interval '1 day'))
on conflict (team_id, during) do nothing
--> !! on-conflict-no-unique-index: ON CONFLICT (team_id, during) matches no unique index or constraint of "team_slot": none has exactly (team_id, during) as its key.

--# when the upsert target is a partitioned table
--# then DO UPDATE returns hits and a nullable last_referrer
insert into item_visit (path, day, last_referrer) values ($1, current_date, $2)
on conflict (path, day) do update set hits = item_visit.hits + 1, last_referrer = coalesce(excluded.last_referrer, item_visit.last_referrer)
returning hits, last_referrer
--> { hits: number; last_referrer: string | null }

--# then a target with part of the key fails because no unique index matches
insert into item_visit (path, day) values ('/', current_date) on conflict (path) do nothing
--> !! on-conflict-no-unique-index: ON CONFLICT (path) matches no unique index or constraint of "item_visit": none has exactly (path) as its key.
