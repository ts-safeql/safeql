--# min_version 180000

--# setup

create extension if not exists btree_gist;

create table team_rate (
  team_id int not null,
  valid_during daterange not null,
  rate numeric(8, 2) not null,
  note text,
  primary key (team_id, valid_during without overlaps)
);

--# when the primary key uses WITHOUT OVERLAPS
--# then a target on the temporal key fails because no unique index matches
insert into team_rate (team_id, valid_during, rate) values (1, '[2026-01-01,2026-02-01)', 10)
on conflict (team_id, valid_during) do nothing
--> !! on-conflict-no-unique-index: ON CONFLICT (team_id, valid_during) matches no unique index or constraint of "team_rate": its primary key on (team_id, valid_during) uses WITHOUT OVERLAPS, and ON CONFLICT cannot infer a temporal key.

--# then DO NOTHING with no target returns a nullable note
insert into team_rate (team_id, valid_during, rate) values (1, '[2026-01-01,2026-02-01)', 10)
on conflict do nothing
returning team_id, rate, note
--> { team_id: number; rate: string; note: string | null }
