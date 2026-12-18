--# setup
create table member (
  id int primary key
);

create table item (
  id int primary key,
  member_id int not null references member (id),
  published_at timestamptz,
  word_count int not null
);

create table note (
  id int primary key,
  item_id int not null references item (id),
  created_at timestamptz not null,
  score int
);

create table tag (
  id int primary key
);

create table item_tag (
  item_id int not null references item (id),
  tag_id int not null references tag (id),
  primary key (item_id, tag_id)
);

--# when a scalar subquery returns one aggregate row
--# then count(*) is a non-null string
select p.id, (select count(*) from note c where c.item_id = p.id) as notes from item p
--> { id: number; notes: string }

--# then count(c.score) is a non-null string
select p.id, (select count(c.score) from note c where c.item_id = p.id) as scored from item p
--> { id: number; scored: string }

--# then max() is nullable
select p.id, (select max(c.created_at) from note c where c.item_id = p.id) as last_note from item p
--> { id: number; last_note: Date | null }

--# then sum() over a whole table is nullable
select (select sum(id) from member) as s
--> { s: string | null }

--# then COALESCE of sum() and 0 is a non-null string
select a.id, coalesce((select sum(p.word_count) from item p where p.member_id = a.id), 0) as words from member a
--> { id: number; words: string }

--# when GROUP BY, HAVING, LIMIT or OFFSET follows the aggregate
--# then count(*) with GROUP BY is nullable
select p.id, (select count(*) from note c where c.item_id = p.id group by c.item_id) as notes from item p
--> { id: number; notes: string | null }

--# then count(*)::int with GROUP BY and LIMIT 1 is nullable
select (select count(*)::int from member group by id limit 1) as c
--> { c: number | null }

--# then count(*) with HAVING is nullable
select p.id, (select count(*) from note c where c.item_id = p.id having count(*) > 5) as busy from item p
--> { id: number; busy: string | null }

--# then count(*) with LIMIT 0 is nullable
select (select count(*) from note limit 0) as n
--> { n: string | null }

--# then count(*) with OFFSET 1 is nullable
select (select count(*) from note offset 1) as n
--> { n: string | null }

--# then count(*)::int with LIMIT 1 is a non-null number
select (select count(*)::int from member limit 1) as c
--> { c: number }

--# when count(*) is wrapped in an expression or left unnamed
--# then count(*) + 1 is a non-null string
select p.id, (select count(*) + 1 from note c where c.item_id = p.id) as next_number from item p
--> { id: number; next_number: string }

--# then count(*)::int is a non-null number
select p.id, (select count(*)::int from item_tag pt where pt.item_id = p.id) as tags from item p
--> { id: number; tags: number }

--# then the unnamed subquery column is named count
select (select count(*) from member)
--> { count: string }

--# then CASE on a count(*) condition is a non-null number
select (select case when count(*) > 0 then 1 else 0 end from member where false) as c
--> { c: number }

--# when a scalar subquery unions two counts
--# then UNION ALL of counts with LIMIT 1 is nullable
select (select count(*) from item union all select count(*) from note limit 1) as n
--> { n: string | null }
--~ n is never null: each count gives one row, so LIMIT 1 always keeps one

--# then UNION of int counts is nullable
select (select count(*)::int from member union select count(*)::int from note) as c
--> { c: number | null }
--~ c is never null: each count gives one row, so the subquery is never empty

--# when a count(*) subquery has no GROUP BY, HAVING or LIMIT
--# then count(*) over a CTE is a non-null string
select (with recent as (select * from item where published_at > now() - interval '7 days') select count(*) from recent) as recent_items
--> { recent_items: string }

--# then count(*) with WHERE false is a non-null string
select (select count(*) from item where false) as n
--> { n: string }

--# then count(*) over a cross join is a non-null string
select (select count(*) from item, tag) as pairs
--> { pairs: string }

--# then the sum of two count(*) subqueries is a non-null string
select (select count(*) from item) + (select count(*) from note) as total
--> { total: string }
