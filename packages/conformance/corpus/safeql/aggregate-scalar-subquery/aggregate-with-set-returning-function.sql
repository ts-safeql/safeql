--# setup
create table item (
  id int primary key,
  word_count int not null
);

create table note (
  id int primary key,
  item_id int not null references item (id)
);

--# when a scalar subquery combines count(*) with a set-returning function
--# then count(*) plus generate_series() in the target list is nullable
select p.id, (select count(*) + generate_series(0, 0) from note c where c.item_id = p.id) as n from item p
--> { id: number; n: string | null }
--~ n is never null: generate_series(0, 0) gives one row beside the count

--# then count(*) over generate_series() in FROM is a non-null string
select p.id, (select count(*) from generate_series(1, p.word_count)) as n from item p
--> { id: number; n: string }
