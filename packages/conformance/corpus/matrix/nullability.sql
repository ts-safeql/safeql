--# setup
create table member (id int primary key, first_name text not null);
create table team (id int primary key, name text not null);

insert into member values (-1, 'a');

--# when the expression reads a non-null column
--# then lower() is non-null
SELECT lower(m.first_name) AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: string }

--# then = is non-null
SELECT m.first_name = 'a' AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: boolean }

--# then coalesce() with a constant fallback is non-null
SELECT coalesce(m.first_name, 'a') AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: string }

--# when the expression reads a column from the outer side of a left join
--# then lower() is nullable
SELECT lower(t.name) AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: string | null }

--# then = is nullable
SELECT t.name = 'a' AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: boolean | null }

--# then coalesce() with a constant fallback is non-null
SELECT coalesce(t.name, 'a') AS v FROM member m LEFT JOIN team t ON t.id = m.id
--> { v: string }
