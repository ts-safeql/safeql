--# setup
create table team (id int primary key, name text not null);

--# when the default postgres.js type mapping applies
--# then array_agg() of a ROW comes back as a nullable string
select array_agg(row(id, name)) as r from team
--> { r: string | null }
