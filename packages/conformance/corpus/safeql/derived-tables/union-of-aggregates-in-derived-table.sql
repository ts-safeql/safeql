--# setup
create table request (
  id int primary key
);

create table note (
  id int primary key
);

--# when a derived table unions aggregate rows
--# then the label is a union of both literals and count() is a string
select d.kind, d.n from (select 'orders' as kind, count(*) as n from request union all select 'reviews', count(*) from note) as d
--> { kind: 'orders' | 'reviews'; n: string }

--# then max() from each branch is nullable
select d.kind, d.top from (select 'order' as kind, max(id) as top from request union all select 'review', max(id) from note) as d
--> { kind: 'order' | 'review'; top: number | null }
