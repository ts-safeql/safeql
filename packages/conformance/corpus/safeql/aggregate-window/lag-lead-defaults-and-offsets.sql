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
--# then lag() and lead() without a default are nullable
select id, lag(salary) over w as previous, lead(salary) over w as next from member window w as (order by hired_on)
--> { id: number; previous: string | null; next: string | null }

--# then lag() and lead() with a non-null default come back as strings
select id, lag(salary, 1, 0::numeric) over (order by hired_on) as previous, lead(full_name, 2, 'none') over (order by hired_on) as later from member
--> { id: number; previous: string; later: string }

--# then lag() with a nullable default is nullable
select id, lag(full_name, 1, title) over (order by hired_on) as previous from member
--> { id: number; previous: string | null }

--# then lag() of a nullable column with a default is nullable
select id, lag(title, 1, 'none') over (order by hired_on) as previous_title from member
--> { id: number; previous_title: string | null }

--# then lead() with a parameter offset is nullable
select id, lead(id, $1::int) over (order by id) as ahead from member
--> { id: number; ahead: number | null }
