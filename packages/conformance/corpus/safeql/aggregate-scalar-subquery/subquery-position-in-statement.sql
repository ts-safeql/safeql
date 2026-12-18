--# setup
create type item_state as enum ('draft', 'published', 'archived');

create table member (
  id int primary key,
  handle text not null unique
);

create table item (
  id int primary key,
  member_id int not null references member (id),
  title text not null,
  state item_state not null,
  word_count int not null
);

create table note (
  id int primary key,
  item_id int not null references item (id),
  created_at timestamptz not null
);

--# when a scalar subquery sits in WHERE
--# then the selected id is a non-null number
select p.id from item p where p.word_count > (select avg(word_count) from item)
--> { id: number }

--# then the id filtered by a row comparison is a non-null number
select p.id from item p where (p.member_id, p.word_count) = (select member_id, max(word_count) from item group by member_id limit 1)
--> { id: number }

--# when a count subquery sits in a CASE branch
--# then CASE without ELSE makes the count nullable
select p.id, case when p.state = 'published' then (select count(*) from note c where c.item_id = p.id) end as notes from item p
--> { id: number; notes: string | null }

--# then CASE with the count in ELSE is a non-null string
select p.id, case when p.state = 'draft' then 0 else (select count(*) from note c where c.item_id = p.id) end as notes from item p
--> { id: number; notes: string }

--# when a scalar subquery sits in ORDER BY, an expression, a join or HAVING
--# then the columns ordered by a count subquery are non-null
select p.id, p.title from item p order by (select count(*) from note c where c.item_id = p.id) desc
--> { id: number; title: string }

--# then a lookup subquery beside GROUP BY is nullable
select (select a.handle from member a where a.id = p.member_id) as handle, count(*) as items from item p group by p.member_id
--> { handle: string | null; items: string }
--~ handle is never null: member_id is a not-null foreign key, so the lookup finds its member

--# then a comparison with an avg() subquery is nullable
select p.id, p.word_count > (select avg(word_count) from item) as above_average from item p
--> { id: number; above_average: boolean | null }
--~ above_average is never null: the outer item row makes avg() of the not-null word_count non-null

--# then division by a sum() subquery is nullable
select p.id, p.word_count::numeric / (select sum(word_count) from item) as share from item p
--> { id: number; share: string | null }
--~ share is never null: the outer item row makes sum() of the not-null word_count non-null

--# then note_id joined on a max() subquery is a non-null number
select p.id, c.id as note_id from item p join note c on c.created_at = (select max(c2.created_at) from note c2 where c2.item_id = p.id)
--> { id: number; note_id: number }

--# then count() with a count subquery in HAVING is a non-null string
select p.member_id, count(*) as items from item p group by p.member_id having count(*) > (select count(*) / 10 from member)
--> { member_id: number; items: string }

--# when a count subquery is the argument of an aggregate
--# then sum() of the count subquery without GROUP BY is nullable
select sum((select count(*) from note c where c.item_id = p.id)) as total from item p
--> { total: string | null }

--# then max() of the count subquery per group is a non-null string
select p.member_id, max((select count(*) from note c where c.item_id = p.id)) as best from item p group by p.member_id
--> { member_id: number; best: string }

--# when a scalar subquery takes parameters
--# then a count with a parameter is a string and a lookup is nullable
select (select count(*) from item where member_id = $1) as n, (select title from item where id = $2) as title
--> { n: string; title: string | null }

--# when a count subquery column is read from a derived table
--# then the count read through a derived table is a non-null string
select d.n from (select (select count(*) from note c where c.item_id = p.id) as n from item p) as d
--> { n: string }

--# then the count from a left joined derived table is nullable
select a.id, d.n from member a left join (select p.member_id, (select count(*) from note c where c.item_id = p.id) as n from item p) as d on d.member_id = a.id
--> { id: number; n: string | null }
