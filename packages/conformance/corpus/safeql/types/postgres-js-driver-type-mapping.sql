--# setup
create table team (id int primary key, name text not null);

--# when the default postgres.js type mapping applies
--# then int8, numeric and money are strings; bytea and jsonb are any
select 1::money as money, B'1'::bit as bit, '\x01'::bytea as bytea, 1::int8 as int8, 1.5::numeric as numeric, now()::date as date, '1 day'::interval as interval, '{1,2}'::int8[] as int8arr, '[1,2)'::int4range as range, point(1,2) as point, '{"a":1}'::jsonb as jsonb
--> { money: string; bit: string; bytea: any; int8: string; numeric: string; date: Date; interval: string; int8arr: string[]; range: string; point: string; jsonb: any }

--# then array_agg() of a ROW comes back as a nullable string
select array_agg(row(id, name)) as r from team
--> { r: string | null }
