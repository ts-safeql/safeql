--# setup
create table item (
  id int primary key,
  word_count int not null
);

create table note (
  id int primary key,
  item_id int not null references item (id)
);

--# when an UPDATE returns a count subquery
--# then the count in RETURNING is a non-null string
update item set word_count = word_count + 1 where id = $1 returning id, (select count(*) from note c where c.item_id = item.id) as notes
--> { id: number; notes: string }
