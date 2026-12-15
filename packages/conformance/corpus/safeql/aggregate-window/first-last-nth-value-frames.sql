--# setup
create type seniority as enum ('junior', 'mid', 'senior', 'principal');
create domain salary as numeric(12, 2) check (value > 0);

create table member (
  id int primary key,
  team_id int,
  full_name text not null,
  level seniority not null,
  hired_on date not null,
  salary salary not null
);

--# when first_value(), last_value() or nth_value() reads a window frame
--# then first_value() over the default frame comes back as a string
select id, first_value(full_name) over (partition by team_id order by hired_on) as first_hire from member
--> { id: number; first_hire: string }
