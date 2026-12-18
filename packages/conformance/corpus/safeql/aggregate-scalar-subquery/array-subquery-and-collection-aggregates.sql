--# setup
create table member (
  id int primary key
);

create table item (
  id int primary key,
  member_id int not null references member (id),
  title text not null
);

create table note (
  id int primary key,
  item_id int not null references item (id),
  created_at timestamptz not null,
  score int
);

create table tag (
  id int primary key,
  name text not null unique
);

create table item_tag (
  item_id int not null references item (id),
  tag_id int not null references tag (id),
  primary key (item_id, tag_id)
);

--# when an ARRAY() subquery collects rows
--# then the ARRAY() result is a non-null string array
select p.id, array(select t.name from item_tag pt join tag t on t.id = pt.tag_id where pt.item_id = p.id order by t.name) as tags from item p
--> { id: number; tags: string[] }

--# then nullable scores come back as nullable elements
select p.id, array(select c.score from note c where c.item_id = p.id) as scores from item p
--> { id: number; scores: (number | null)[] }

--# then ARRAY() of grouped counts is a non-null string array
select array(select count(*) from note group by item_id) as counts
--> { counts: string[] }

--# when a scalar subquery collects rows with array_agg() or jsonb_agg()
--# then array_agg() is nullable
select p.id, (select array_agg(c.id order by c.created_at) from note c where c.item_id = p.id) as note_ids from item p
--> { id: number; note_ids: number[] | null }

--# then COALESCE of array_agg() and '{}' is a non-null number array
select p.id, coalesce((select array_agg(c.id) from note c where c.item_id = p.id), '{}') as note_ids from item p
--> { id: number; note_ids: number[] }

--# then jsonb_agg() is nullable
select a.id, (select jsonb_agg(p.title) from item p where p.member_id = a.id) as titles from member a
--> { id: number; titles: string[] | null }
