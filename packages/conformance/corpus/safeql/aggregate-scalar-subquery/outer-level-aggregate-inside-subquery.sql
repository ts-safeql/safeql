--# setup
create table member (
  id int primary key,
  handle text not null unique,
  karma int not null default 0
);

create table item (
  id int primary key,
  member_id int not null references member (id),
  word_count int not null
);

create table note (
  id int primary key,
  score int
);

create table tag (
  id int primary key
);

insert into member values (1, 'ann', 0);

--# when an aggregate in a subquery takes only outer columns
--# then count() of an outer column over an inner table is nullable
select (select count(a.id) from tag) as n from member a
--> { n: string | null }

--# then sum() of an outer column over an inner table is nullable
select (select sum(p.word_count) from tag) as words from item p
--> { words: string | null }

--# then max() of an outer column without FROM is nullable
select (select max(p.word_count)) as longest from item p
--> { longest: number | null }

--# then count() of an outer column without FROM is a non-null string
select (select count(p.id)) as n from item p
--> { n: string }

--# then a grouped outer count() over an inner table is nullable
select p.member_id, (select count(p.id) from tag) as n from item p group by p.member_id
--> { member_id: number; n: string | null }
--~ n is never null: the subquery is empty only when tag is, and the seed fills tag

--# then a grouped outer count() without FROM is a non-null string
select p.member_id, (select count(p.id)) as n from item p group by p.member_id
--> { member_id: number; n: string }

--# when outer columns appear in the aggregate, FILTER or WHERE of a subquery
--# then count() over outer and inner columns is a non-null string
select a.id, (select count(a.id + p.id) from item p) as n from member a
--> { id: number; n: string }

--# then count(*) with an outer max() in WHERE is a non-null string
select p.member_id, (select count(*) from note c where c.score > max(p.word_count)) as n from item p group by p.member_id
--> { member_id: number; n: string }

--# then an outer array_agg() over an inner table is nullable
select (select array_agg(a.handle) from tag limit 1) as handles from member a
--> { handles: string[] | null }

--# then count(*) with an outer-only WHERE is a non-null string
select (select count(*) from tag where a.karma > 10) as n from member a
--> { n: string }

--# then EXISTS with an outer count() is a non-null boolean
select p.member_id, exists (select 1 from tag where count(p.id) > 2) as prolific from item p group by p.member_id
--> { member_id: number; prolific: boolean }

--# then an outer max() plus an inner count(*) is a non-null string
select p.member_id, (select max(p.word_count) + count(*) from tag) as mixed from item p group by p.member_id
--> { member_id: number; mixed: string }

--# then count(*) with an outer-only FILTER over a table is nullable
select (select count(*) filter (where a.karma > 0) from item p limit 1) as n from member a
--> { n: string | null }

--# then count(*) with an outer-only FILTER without FROM is non-null
select (select count(*) filter (where a.karma > 0)) as n from member a
--> { n: string }

--# when an outer-only FILTER makes count(*) an aggregate of the outer query
--# then the query fails because a.id is not in GROUP BY
select a.id, (select count(*) filter (where a.karma > 0) from item p where p.member_id = a.id) as n from member a
--> !! postgres-error: column "a.id" must appear in the GROUP BY clause or be used in an aggregate function

--# when a scalar subquery reads only outer columns
--# then a subquery with a FROM of its own is nullable
select (select a.handle from tag limit 1) as handle from member a
--> { handle: string | null }

--# then a subquery without FROM is non-null
select (select a.handle) as handle from member a
--> { handle: string }

--# when a bare column name in an aggregate inside a subquery is resolved
--# then a name the inner FROM has is counted there as a non-null string
select (select count(id) from tag) as n from member
--> { n: string }

--# then a name only the outer FROM has is counted there and is nullable
select (select count(karma) from tag) as n from member
--> { n: string | null }

--# when an outer column reaches a subquery's aggregate another way
--# then a derived table's column counted over an inner table is nullable
select (select count(d.k) from tag) as n from (select karma as k from member) d
--> { n: string | null }

--# then a derived table's column counted without FROM is non-null
select (select count(d.k)) as n from (select karma as k from member) d
--> { n: string }

--# then an outer column inside a function call counted over tag is nullable
select (select count(lower(a.handle)) from tag) as n from member a
--> { n: string | null }

--# then a function of outer and inner columns is counted inside, as non-null
select (select count(coalesce(a.handle, t.id::text)) from tag t) as n from member a
--> { n: string }

--# then a USING column counted over an inner table is nullable
select (select count(member_id) from tag) as n from item p join item q using (member_id)
--> { n: string | null }

--# then a USING column counted without FROM is non-null
select (select count(member_id)) as n from item p join item q using (member_id)
--> { n: string }

--# then a WITH query's column counted over an inner table is nullable
with m as (select id from member) select (select count(m.id) from tag) as n from m
--> { n: string | null }

--# then a WITH query's column counted without FROM is non-null
with m as (select id from member) select (select count(m.id)) as n from m
--> { n: string }

--# when a derived table inside a subquery reuses the alias of the outer query
--# then its max() stays inside, so a WHERE with no match gives NULL
select (select (select 1 from (select max(a.id) as top from member a) as d) from member a where a.id = v.x) as one from (values (1), (-1)) as v (x)
--> { one: number | null }

--# then the same holds for a WITH query
select (select (with d as (select max(a.id) as top from member a) select 1 from d) from member a where a.id = v.x) as one from (values (1), (-1)) as v (x)
--> { one: number | null }

--# then the same holds for one side of a UNION ALL
select (select (select count(*) from (select max(a.id) as top from member a union all select 1) as d) from member a where a.id = v.x) as n from (values (1), (-1)) as v (x)
--> { n: string | null }
