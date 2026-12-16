-- Casting a JSON null to a number or boolean depends on the Postgres version.
--
-- Up to 17 the cast fails. From 18 it returns NULL. When SafeQL sees a constant JSON null, it reports
-- the error up to 17 and types the column null from 18. A value read from a column is unseen, so its
-- cast is typed non-null up to 17 and nullable from 18.

--# setup
create domain amount as jsonb;
create domain shoe_size as int4 not null;

create table item (
  quantity jsonb not null,
  price amount not null,
  sizes jsonb[] not null
);

insert into item values ('1', '2', array['3'::jsonb]);
insert into item select 'null', 'null', array['null'::jsonb]
where current_setting('server_version_num')::int >= 180000;

--# when a constant JSON null is cast to int4
--# then the cast fails up to PostgreSQL 17 and is null on 18
select ('null'::jsonb)::int4 as n
--> !! postgres-error: cannot cast jsonb null to type integer
--> [pg18] { n: null }

--# then the same holds in the second part of a UNION
select 1 as n union all select ('null'::jsonb)::int4
--> !! postgres-error: cannot cast jsonb null to type integer
--> [pg18] { n: number | null }

--# then the same holds after a star
select 1 as id, 2 as n union all select i.*, ('null'::jsonb)::int4 from (values (1)) as i(id)
--> !! postgres-error: cannot cast jsonb null to type integer
--> [pg18] { id: number; n: number | null }

--# then an SQL NULL cast to jsonb first does not fail
select 1 as n union all select null::jsonb::int4
--> { n: number | null }

--# when a JSON number read from a jsonb column is cast to int4
--# then the result is number, and nullable on PostgreSQL 18
select quantity::int4 as n from item
--> { n: number }
--> [pg18] { n: number | null }

--# then the same holds for a column of a domain over jsonb
select price::int4 as price from item
--> { price: number }
--> [pg18] { price: number | null }

--# then the elements of a jsonb array cast to int4[] follow the same rule
select sizes::int4[] as sizes from item
--> { sizes: number[] }
--> [pg18] { sizes: (number | null)[] }

--# then elements cast to a NOT NULL domain are never null
select coalesce(array['1'::jsonb])::shoe_size[]::int4[] as sizes
--> { sizes: number[] }

--# when a number constant is cast to a number type
--# then it is non-null on every version, as a constant is no jsonb
select 1.5::numeric as half, 1e3::float4 as thousand, 3000000000::numeric as big
--> { half: string; thousand: number; big: string }
