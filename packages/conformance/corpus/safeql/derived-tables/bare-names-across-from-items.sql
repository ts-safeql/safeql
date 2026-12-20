--# setup
create table member (
  id int primary key,
  handle text not null
);

create table item (
  id int primary key,
  handle int,
  title text not null
);

create table note (
  id int primary key,
  body text
);

insert into member values (1, 'ann');

--# when a bare name inside a derived table is resolved
--# then a name the derived table's own item has reads that item
select (select d.h from (select handle as h from item) as d limit 1) as h from member
--> { h: number | null }

--# then a name its item lacks reads the column of the query around it
select (select d.h from (select handle as h from note) as d limit 1) as h from member
--> { h: string | null }

--# then a name its alias list renames away reads the query around it
select (select d.h from (select handle as h from item as i (item_id, item_handle)) as d limit 1) as h from member
--> { h: string | null }

--# when a FROM holds several WITH queries or derived tables
--# then each bare name reads the one WITH query that has it
with a as (select id, handle from member), b as (select title from item) select handle, title from a, b
--> { handle: string; title: string }

--# then a bare name of the nullable side of a LEFT JOIN is nullable
with a as (select id, handle from member), b as (select id as item_id, title from item) select handle, title from a left join b on b.item_id = a.id
--> { handle: string; title: string | null }

--# then each bare name reads the one derived table that has it
select handle, body from (select handle from member) as x, (select body from note) as y
--> { handle: string; body: string | null }
