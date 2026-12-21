--# min_version 170000

--# setup
create table team (
  id int primary key,
  name text not null,
  motto text
);

create table member (
  id int primary key,
  team_id int,
  display_name text
);

create table tag (
  label text not null,
  member_name text
);

insert into team values (1, 'core', null), (2, 'web', null);
insert into member values (1, 1, 'Ann');
insert into tag values ('ship it', 'Ann');

--# when MERGE reads its source from an inner join
--# then the columns the join ON compares are non-null
merge into team t
using member m join tag g on g.member_name = m.display_name
on t.id = m.team_id
when matched then update set motto = g.label
returning t.name, m.display_name, g.member_name
--> { name: string; display_name: string; member_name: string }

--# then a NOT MATCHED BY SOURCE action keeps them nullable
merge into team t
using member m join tag g on g.member_name = m.display_name
on t.id = m.team_id
when matched then update set motto = g.label
when not matched by source then update set motto = null
returning t.name, m.display_name, g.member_name
--> { name: string; display_name: string | null; member_name: string | null }
