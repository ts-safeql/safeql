-- The columns of a function that returns setof a table's row type are nullable.
--
-- Postgres doesn't apply the table's NOT NULL constraints to a function's result, so any column can be
-- NULL, whatever the function's body does.

--# setup
create table member (
  id int primary key
);

create function return_nothing()
  returns setof member
  language sql
    as $$
      select *
      from member
      where false;
    $$;

--# when a function returns setof a table's row type
--# then the function's columns are nullable, whatever the table declares
select * from return_nothing()
--> { id: number | null }
--~ id is never null: return_nothing() returns no rows
