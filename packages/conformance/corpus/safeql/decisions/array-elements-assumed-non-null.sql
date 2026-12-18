-- Array elements are typed non-null by default.
--
-- Postgres can't declare array elements NOT NULL, so strictly any element can be null. Writing
-- (T | null)[] everywhere would get in the way of the common case. Set arrayElements to "strict" to type
-- elements nullable.

--# setup
create table member (tags text[] not null);

--# when the arrayElements option is unset
--# then the elements of a text[] column are non-null
select tags from member
--> { tags: string[] }

--# then unnest() of a text[] column gives non-null text
select t from member, unnest(tags) as t
--> { t: string }
