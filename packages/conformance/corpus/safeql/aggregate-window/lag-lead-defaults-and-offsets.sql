--# setup
create domain salary as numeric(12, 2) check (value > 0);

create table member (
  id int primary key,
  full_name text not null,
  title text,
  hired_on date not null,
  salary salary not null
);

--# when lag() or lead() reads another row
--# then lag() and lead() with a non-null default come back as strings
select id, lag(salary, 1, 0::numeric) over (order by hired_on) as previous, lead(full_name, 2, 'none') over (order by hired_on) as later from member
--> { id: number; previous: string; later: string }
