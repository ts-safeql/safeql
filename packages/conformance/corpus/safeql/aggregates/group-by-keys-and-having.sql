--# setup
create type request_status as enum ('pending', 'paid', 'shipped', 'cancelled');

create table member (
  id int primary key,
  name text not null,
  email text
);

create table item (
  category text,
  weight_g int
);

create table request (
  id int primary key,
  member_id int not null references member (id),
  status request_status not null,
  placed_at timestamptz not null,
  coupon text
);

create table request_item (
  quantity int not null check (quantity > 0)
);

--# when rows are grouped by a column
--# then count(DISTINCT) of status and of coupon are non-null
select member_id, count(distinct status) as statuses, count(distinct coupon) as coupons from request group by member_id
--> { member_id: number; statuses: string; coupons: string }

--# then count(*) filtered by HAVING is non-null
select member_id, count(*) as n from request group by member_id having count(*) > 2
--> { member_id: number; n: string }

--# when HAVING is used without GROUP BY
--# then sum() over the single group is nullable
select sum(quantity) as units from request_item having count(*) > 0
--> { units: string | null }
--~ units is never null: HAVING keeps the group only when it has rows, and quantity is not null

--# when rows are grouped by an expression or a nullable key
--# then the date_trunc() key comes back as a non-null Date
select date_trunc('month', placed_at) as month, count(*) as n, sum(case when coupon is null then 0 else 1 end) as couponed from request group by 1
--> { month: Date; n: string; couponed: string }

--# then the category key and max(weight_g) are nullable
select category, count(*) as n, max(weight_g) as heaviest from item group by category
--> { category: string | null; n: string; heaviest: number | null }

--# when rows are grouped by a primary key
--# then of the member columns, only email is nullable
select c.id, c.name, c.email, count(o.id) as request from member c join request o on o.member_id = c.id group by c.id
--> { id: number; name: string; email: string | null; request: string }

--# when WHERE false removes every row
--# then only max() is nullable
select count(*) as n, max(id) as top from request where false
--> { n: string; top: number | null }

--# then max() per group of a not-null column is non-null
select member_id, count(*) as n, max(id) as top from request where false group by member_id
--> { member_id: number; n: string; top: number }
