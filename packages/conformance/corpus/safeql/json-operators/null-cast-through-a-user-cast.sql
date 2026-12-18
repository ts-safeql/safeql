--# setup
create function read_number(json) returns int4 language sql as $$ select 1 $$;
create cast (json as int4) with function read_number(json);

--# when a constant JSON null of type json goes through a user-defined cast to int4
--# then the type follows the user function, not the constant null
select ('null'::json)::int4 as n
--> { n: number | null }
--~ n is never null: the user function returns 1
