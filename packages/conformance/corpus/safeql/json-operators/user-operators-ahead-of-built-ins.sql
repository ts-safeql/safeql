--# setup
create table member (
  id int primary key,
  settings jsonb not null
);
insert into member values (1, '{"size": "3"}');
create schema shadow;
create function shadow.setting_number(jsonb, text) returns integer language sql immutable
  as $$ select ($1 operator(pg_catalog.->>) $2)::integer $$;
create operator shadow.->> (leftarg = jsonb, rightarg = text, function = shadow.setting_number);
create function shadow.jsonb_typeof(jsonb) returns text language sql immutable
  as $$ select null::text $$;
set search_path = shadow, pg_catalog, public;

--# when a schema ahead of pg_catalog shadows a jsonb operator
--# then ->> follows the shadow operator and is a nullable number
select settings ->> 'size' as size from member
--> { size: number | null }

--# then OPERATOR(pg_catalog.->>) is the built-in and a nullable string
select settings operator(pg_catalog.->>) 'size' as size from member
--> { size: string | null }

--# when a schema ahead of pg_catalog shadows a jsonb function
--# then jsonb_typeof() follows the shadow function and is nullable
select jsonb_typeof(settings) as kind from member
--> { kind: string | null }

--# then pg_catalog.jsonb_typeof() is the built-in and non-null
select pg_catalog.jsonb_typeof(settings) as kind from member
--> { kind: string }
