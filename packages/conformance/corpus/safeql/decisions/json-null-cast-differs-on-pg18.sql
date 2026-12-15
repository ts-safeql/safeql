-- Casting a JSON null to a number or boolean depends on the Postgres version.
--
-- Up to 17 the cast fails. From 18 it returns NULL. When SafeQL sees a constant JSON null, it reports
-- the error up to 17 and types the column null from 18. A value read from a column is unseen, so its
-- cast is typed non-null up to 17 and nullable from 18.

--# setup
create table item (
  quantity jsonb not null
);

insert into item values ('1');

--# when a JSON number read from a jsonb column is cast to int4
--# then the result is number, and nullable on PostgreSQL 18
select quantity::int4 as n from item
--> { n: number }
--> [pg18] { n: number | null }

--# when a number constant is cast to a number type
--# then it is non-null on every version, as a constant is no jsonb
select 1.5::numeric as half, 1e3::float4 as thousand, 3000000000::numeric as big
--> { half: string; thousand: number; big: string }
