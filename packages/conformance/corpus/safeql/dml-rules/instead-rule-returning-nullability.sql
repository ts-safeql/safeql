--# setup
create table team (
  id int not null,
  name text not null
);
create table team_draft (
  id int,
  name text
);
create rule team_into_draft as on insert to team
  do instead insert into team_draft values (new.id, new.name)
  returning team_draft.id, team_draft.name;

create table member (
  id int primary key,
  first_name text not null
);
create table member_slug (
  member_id int primary key,
  slug text not null
);

--# when an INSTEAD rule sends the insert into a table of nullable columns
--# then parameter values return a nullable id and name
insert into team (id, name) values ($1, $2) returning id, name
--> { id: number | null; name: string | null }

--# then literal values with RETURNING * return a non-null id and name
insert into team (id, name) values (1, 'core') returning *
--> { id: number; name: string }

--# then a SELECT from nullable columns returns nullable id and name
insert into team select id, name from team_draft returning id, name
--> { id: number | null; name: string | null }

--# then shout, upper() of a parameter, is nullable, and the literal id is not
insert into team (id, name) values (1, $1) returning upper(name) as shout, id
--> { shout: string | null; id: number }

--# then the id from an INSERT in a WITH query is nullable
with moved as (insert into team (id, name) values ($1, 'core') returning id)
select id, count(*) over () as total from moved
--> { id: number | null; total: string }

--# then a LEFT JOIN SELECT with COALESCE returns id and name as non-null
insert into team (id, name)
select m.id, coalesce(s.slug, m.first_name)
from member m
left join member_slug s on s.member_id = m.id
returning id, name
--> { id: number; name: string }

--# then DEFAULT VALUES returns a nullable id
insert into team default values returning id
--> { id: number | null }
