--# setup
create table member (
  id int primary key
);

create table item (
  id int primary key,
  member_id int not null references member (id),
  word_count int not null
);

create table note (
  id int primary key,
  item_id int not null references item (id)
);

--# when a scalar subquery nests or joins correlated aggregates
--# then max() of a nested count subquery is nullable
select a.id, (select max((select count(*) from note c where c.item_id = p.id)) from item p where p.member_id = a.id) as most_notes from member a
--> { id: number; most_notes: string | null }

--# then count() over a left join is a non-null string
select a.id, (select count(c.id) from item p left join note c on c.item_id = p.id where p.member_id = a.id) as notes_received from member a
--> { id: number; notes_received: string }

--# then count(*) correlated two levels deep is a non-null string
select a.id, (select count(*) from item p where p.member_id = a.id and p.word_count > (select avg(p2.word_count) from item p2 where p2.member_id = a.id)) as long_items from member a
--> { id: number; long_items: string }
