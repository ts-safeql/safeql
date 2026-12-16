--# setup
create schema shadow;
create function shadow.list_values(jsonb, text) returns setof jsonb language sql
  as $$ values ('42'::jsonb), (null) $$;
create operator shadow.-> (leftarg = jsonb, rightarg = text, function = shadow.list_values);
set search_path = shadow, pg_catalog, public;

--# when a user-defined operator reads a JSON null and the result is cast to int4
--# then the type follows the operator's results, not the constant null
select ('{"a": null}'::jsonb -> 'a')::int4 as n
--> { n: number | null }
