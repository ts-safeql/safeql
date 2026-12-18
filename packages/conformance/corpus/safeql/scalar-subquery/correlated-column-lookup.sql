--# setup

create type item_state as enum ('draft', 'published', 'archived');
create domain slug as text check (value ~ '^[a-z0-9-]+$');

create table team (
  id int primary key,
  name text not null
);

create table member (
  id int primary key,
  handle text not null,
  display_name text,
  team_id int references team (id),
  manager_id int references member (id),
  full_name text not null,
  title text
);

create table item (
  id int primary key,
  slug slug not null,
  title text not null,
  state item_state not null
);

create table note (
  id int primary key,
  item_id int not null references item (id),
  member_id int references member (id)
);

--# when a scalar subquery looks up a column of the row an outer id points to
--# then a lookup of a not-null column is nullable
select c.id, (select p.title from item p where p.id = c.item_id) as item_title from note c
--> { id: number; item_title: string | null }
--~ item_title is never null: item_id is a not-null foreign key, so the lookup finds its item

--# then a lookup of a nullable column is nullable
select c.id, (select a.display_name from member a where a.id = c.member_id) as commenter from note c
--> { id: number; commenter: string | null }

--# then an enum lookup is a nullable enum
select c.id, (select p.state from item p where p.id = c.item_id) as state from note c
--> { id: number; state: 'draft' | 'published' | 'archived' | null }
--~ state is never null: item_id is a not-null foreign key, so the lookup finds its item

--# then a domain lookup is a nullable string
select c.id, (select p.slug from item p where p.id = c.item_id) as slug from note c
--> { id: number; slug: string | null }
--~ slug is never null: item_id is a not-null foreign key, so the lookup finds its item

--# when a lookup subquery is an operand of COALESCE, || or concat()
--# then COALESCE of lookups ending in a literal is non-null
select c.id, coalesce((select a.display_name from member a where a.id = c.member_id), (select a.handle from member a where a.id = c.member_id), 'anonymous') as name from note c
--> { id: number; name: string }

--# then COALESCE of a nullable column and a lookup is nullable
select e.id, coalesce(e.title, (select m.title from member m where m.id = e.manager_id)) as title from member e
--> { id: number; title: string | null }

--# then || with a lookup subquery is nullable
select e.id, e.full_name || ' (' || (select d.name from team d where d.id = e.team_id) || ')' as label from member e
--> { id: number; label: string | null }

--# then concat() with a lookup subquery is a non-null string
select e.id, concat(e.full_name, ' / ', (select d.name from team d where d.id = e.team_id)) as label from member e
--> { id: number; label: string }
